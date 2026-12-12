use aiken/fuzz
use cardano/assets.{from_lovelace}
use constant/typev2.{
  BpmnEnactDatum, Compensated, InitRefund, Start, Task, Uncompensated,
}
use constant/value.{proceed_fee}
use helper/test_helper.{
  get_buyer_address, get_buyer_pkh, get_datum_end, get_datum_start,
  get_datum_task1, get_datum_task2, get_nth_workflow, get_script_address,
  get_script_hash, get_seller_address, get_seller_pkh, get_seller_staked_address,
  get_stt_value, get_stt_value_with_lovelace, stt_token_name,
}
use mocktail.{
  complete, mint, mocktail_tx, required_signer_hash, tx_in, tx_in_inline_datum,
  tx_out, tx_out_inline_datum,
}
use mocktail/virgin_output_reference.{mock_tx_hash, mock_utxo_ref}
use validatorv2

test enact_bpmn_start() {
  let datum_out = get_datum_start()
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          0,
          from_lovelace(5_000_000),
          get_seller_address(),
        )
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test enact_bpmn_task1_from_genesis() {
  let datum_in = get_datum_start()
  let datum_out = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Task,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test enact_bpmn_task2_active() {
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Task,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test enact_bpmn_task_branch_and_to_terminal() {
  // Branch 0 -> 2 directly, then 2 -> 3 (terminal)
  let datum_0 = get_datum_start()
  let datum_2 = get_datum_task2()
  let datum_end = get_datum_end()

  let tx_branch =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_0)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_2)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  let tx_to_end =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(1), 0, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_2)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_end)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  and {
    validatorv2.enact_bpmn.spend(
      Some(datum_0),
      Task,
      mock_utxo_ref(0, 1),
      tx_branch,
    ),
    validatorv2.enact_bpmn.spend(
      Some(datum_2),
      Task,
      mock_utxo_ref(1, 0),
      tx_to_end,
    ),
  }
}

test enact_bpmn_uncompensated_finalize() {
  let datum_in = get_datum_end()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  and {
    validatorv2.enact_bpmn.spend(
      Some(datum_in),
      Uncompensated,
      mock_utxo_ref(0, 1),
      mock_tx,
    ),
    validatorv2.enact_bpmn.mint(Uncompensated, get_script_hash(), mock_tx),
  }
}

test enact_bpmn_uncompensated_with_change_and_split_seller_outputs() {
  let datum_in = get_datum_end()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_buyer_address(), from_lovelace(4_000_000))
      |> tx_out(True, get_seller_address(), from_lovelace(1_200_000))
      |> tx_out(True, get_seller_staked_address(), from_lovelace(2_500_000))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  and {
    validatorv2.enact_bpmn.spend(
      Some(datum_in),
      Uncompensated,
      mock_utxo_ref(0, 1),
      mock_tx,
    ),
    validatorv2.enact_bpmn.mint(Uncompensated, get_script_hash(), mock_tx),
  }
}

test enact_bpmn_compensated_cancel_active_and_terminal() {
  let datum_active = get_datum_task1()
  let datum_term = get_datum_end()

  let tx_active =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_active)
      |> tx_out(True, get_buyer_address(), from_lovelace(proceed_fee))
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  let tx_term =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 2, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_term)
      |> tx_out(True, get_seller_address(), from_lovelace(3_500_000))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  and {
    validatorv2.enact_bpmn.spend(
      Some(datum_active),
      Compensated,
      mock_utxo_ref(0, 1),
      tx_active,
    ),
    validatorv2.enact_bpmn.mint(Compensated, get_script_hash(), tx_active),
    validatorv2.enact_bpmn.spend(
      Some(datum_term),
      Compensated,
      mock_utxo_ref(0, 2),
      tx_term,
    ),
    validatorv2.enact_bpmn.mint(Compensated, get_script_hash(), tx_term),
  }
}

test enact_bpmn_init_refund_without_buyer_signature() {
  let datum_in = get_datum_start()
  let locked_lovelace = 5_000_000
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          1,
          get_stt_value_with_lovelace(locked_lovelace),
          get_script_address(),
        )
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(locked_lovelace))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  and {
    validatorv2.enact_bpmn.spend(
      Some(datum_in),
      InitRefund,
      mock_utxo_ref(0, 1),
      mock_tx,
    ),
    validatorv2.enact_bpmn.mint(InitRefund, get_script_hash(), mock_tx),
  }
}

test prop_enact_bpmn_task_fuzz(
  sample via fuzz.tuple(
    fuzz.int_between(0, 100),
    fuzz.bytearray_between(32, 64),
  ),
) {
  let (step, cid) = sample
  let base = get_datum_start()
  let old_cid =
    if step == 0 {
      None
    } else {
      Some(cid)
    }
  let datum_in =
    BpmnEnactDatum {
      ..base,
      workflow: get_nth_workflow(step, False),
      artifactCid: old_cid,
    }
  let datum_out =
    BpmnEnactDatum {
      ..base,
      workflow: get_nth_workflow(step + 1, False),
      artifactCid: Some(cid),
    }

  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Task,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}
