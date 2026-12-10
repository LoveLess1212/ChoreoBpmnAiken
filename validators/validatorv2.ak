use aiken/collection/dict
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, OutputReference, Transaction, find_input}
use constant/typev2.{
  BpmnEnactDatum, Compensated, EnactActions, InitRefund, Start, Task,
  Uncompensated,
}
use constant/value.{proceed_fee}
use helper/helper.{
  any_input_from, get_all_value_to, inputs_with_policy, is_next_task_valid,
  is_valid_ipfs_cid, is_valid_proceed_transition, outputs_with_policy,
}
use vodka_extra_signatories.{all_key_signed}

validator enact_bpmn {
  spend(
    _datum: Option<BpmnEnactDatum>,
    redeemer: EnactActions,
    utxo: OutputReference,
    self: Transaction,
  ) {
    // the utxo that is being spent
    let Transaction { inputs, outputs, extra_signatories, .. } = self
    // get the transaction data and store it in inputs, outputs, extra_signatories
    expect Some(own_input) = find_input(inputs, utxo)

    expect Script(own_script_hash) = own_input.output.address.payment_credential
    // Ensure the spent UTxO itself holds the STT and is the sole STT input in this tx
    expect [input] = inputs_with_policy(inputs, own_script_hash)
    expect input == own_input

    when redeemer is {
      Task -> {
        // Require unique continuing STT output
        expect [output] = outputs_with_policy(outputs, own_script_hash)
        // extract datum input
        expect InlineDatum(raw_input_datum) = input.output.datum
        expect old_datum: BpmnEnactDatum = raw_input_datum
        let BpmnEnactDatum {
          buyer,
          seller,
          thirdParty,
          workflow: old_workflow,
          hashBpmn,
          artifactCid: old_artifactCid,
          proceed,
        } = old_datum
        // extract datum output
        expect InlineDatum(raw_output_datum) = output.datum
        expect new_datum: BpmnEnactDatum = raw_output_datum
        let BpmnEnactDatum {
          workflow: new_workflow,
          artifactCid: new_artifactCid,
          proceed: new_proceed,
          ..
        } = new_datum

        // construct expected output datum
        let expected_output_datum =
          BpmnEnactDatum {
            buyer,
            seller,
            thirdParty,
            workflow: new_workflow,
            hashBpmn,
            artifactCid: new_artifactCid,
            proceed,
          }

        // validate 
        let is_output_to_script =
          output.address.payment_credential == Script(own_script_hash)
        let is_new_task_valid = is_next_task_valid(old_workflow, new_workflow)
        let is_proceed_valid =
          is_valid_proceed_transition(
            proceed,
            new_proceed,
            input.output.value,
            output.value,
          )
        let is_both_parties_signed =
          all_key_signed(extra_signatories, [buyer, seller])
        // Only validate old_artifactCid if it's not empty (InitState case)
        let is_old_artifact_valid =
          if old_artifactCid == None {
            True
          } else {
            is_valid_ipfs_cid(old_artifactCid)
          }
        and {
          is_output_to_script,
          new_datum == expected_output_datum,
          is_new_task_valid,
          is_proceed_valid,
          is_both_parties_signed,
          is_valid_ipfs_cid(new_artifactCid),
          is_old_artifact_valid,
        }
      }
      Compensated -> {
        // Can only compensate once active (after at least one Task has run), no STT output generated
        expect [] = outputs_with_policy(outputs, own_script_hash)
        expect InlineDatum(raw_input_datum) = input.output.datum
        expect old_datum: BpmnEnactDatum = raw_input_datum
        let BpmnEnactDatum { buyer, seller, workflow, proceed, .. } = old_datum
        let is_active_state = workflow.incoming != None
        let is_both_parties_signed =
          all_key_signed(extra_signatories, [buyer, seller])
        let seller_payout =
          assets.lovelace_of(get_all_value_to(outputs, seller))

        let is_seller_refunded = and {
            proceed == proceed_fee,
            assets.lovelace_of(input.output.value) == proceed_fee,
            seller_payout >= proceed_fee,
          }

        and {
          is_active_state,
          is_both_parties_signed,
          is_seller_refunded,
        }
      }
      Uncompensated -> {
        // Normal termination at final node, no STT output generated
        expect [] = outputs_with_policy(outputs, own_script_hash)
        expect InlineDatum(raw_input_datum) = input.output.datum
        expect old_datum: BpmnEnactDatum = raw_input_datum
        let BpmnEnactDatum { buyer, seller, workflow, proceed, .. } = old_datum
        let is_both_parties_signed =
          all_key_signed(extra_signatories, [buyer, seller])
        let seller_payout =
          assets.lovelace_of(get_all_value_to(outputs, seller))

        let is_proceed_paid = and {
            proceed == proceed_fee,
            assets.lovelace_of(input.output.value) == proceed_fee,
            seller_payout >= proceed_fee,
          }
        and {
          is_both_parties_signed,
          is_proceed_paid,
          workflow.incoming != None,
          workflow.outgoing == None,
        }
      }
      InitRefund -> {
        expect [] = outputs_with_policy(outputs, own_script_hash)
        expect InlineDatum(raw_input_datum) = input.output.datum
        expect old_datum: BpmnEnactDatum = raw_input_datum
        let BpmnEnactDatum { buyer: _, seller, workflow, .. } = old_datum
        // Only callable in the initial state right after Start (before any Task runs)
        let is_initial_state = workflow.incoming == None
        // Ensure refund goes back to the original funder's address regardless of change output ordering
        let seller_payout =
          assets.lovelace_of(get_all_value_to(outputs, seller))
        let is_proceed_refunded =
          seller_payout >= assets.lovelace_of(input.output.value)
        // Require seller signature so third parties cannot grief-cancel the workflow
        and {
          is_initial_state,
          is_proceed_refunded,
          all_key_signed(extra_signatories, [seller]),
        }
      }

      _ -> False
    }
  }

  mint(redeemer: EnactActions, policy_id: PolicyId, self: Transaction) {
    when redeemer is {
      Start -> {
        let Transaction { inputs, outputs, mint, extra_signatories, .. } = self
        expect [Pair(_asset_name, quantity)] =
          mint |> assets.tokens(policy_id) |> dict.to_pairs()
        expect [state_output] = outputs_with_policy(outputs, policy_id)

        expect InlineDatum(raw_datum) = state_output.datum
        expect datum: BpmnEnactDatum = raw_datum
        let BpmnEnactDatum { buyer, seller, proceed, .. } = datum

        let is_output_to_script =
          state_output.address.payment_credential == Script(policy_id)
        let is_both_parties_signed =
          all_key_signed(extra_signatories, [buyer, seller])
        let is_proceed_valid = and {
            proceed == proceed_fee,
            assets.lovelace_of(state_output.value) == proceed_fee,
          }
        let is_inital_state = and {
            datum.workflow.incoming == None,
            datum.workflow.outgoing != None,
            datum.artifactCid == None,
          }
        and {
          is_output_to_script,
          is_both_parties_signed,
          is_proceed_valid,
          is_inital_state,
          // only mint 1 token for the state output
          quantity == 1,
          // the seller should be the one who fund
          any_input_from(inputs, seller),
        }
      }
      Compensated | Uncompensated | InitRefund -> {
        expect [Pair(_asset_name, quantity)] =
          self.mint |> assets.tokens(policy_id) |> dict.to_pairs()
        quantity == -1
      }

      _ -> False
    }
  }

  else(_) {
    fail
  }
}
