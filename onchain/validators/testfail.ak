use aiken/primitive/bytearray
use cardano/assets.{add, from_lovelace}
use constant/typev2.{
  BpmnEnactDatum, Compensated, Enrich, InitRefund, NodeState, Start, Task,
  Uncompensated,
}
use constant/value.{proceed_fee}
use helper/test_helper.{
  generate_artifact_cid, get_buyer_address, get_buyer_pkh, get_datum_end,
  get_datum_start, get_datum_task1, get_datum_task2, get_other_address,
  get_other_pkh, get_script_address, get_script_hash, get_seller_address,
  get_seller_pkh, get_stt_value, get_stt_value_with_lovelace, stt_token_name,
}
use mocktail.{
  complete, mint, mocktail_tx, required_signer_hash, tx_in, tx_in_inline_datum,
  tx_out, tx_out_inline_datum,
}
use mocktail/virgin_key_hash.{mock_key_hash}
use mocktail/virgin_output_reference.{mock_tx_hash, mock_utxo_ref}
use validatorv2

// ============================================================================
// 1. `spend` Preamble Failures (STT Binding & Uniqueness — Item 4)
// ============================================================================

test spend_fails_when_own_input_missing() fail {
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
    mock_utxo_ref(9, 9),
    mock_tx,
  )
}

test spend_fails_when_own_input_has_no_stt() fail {
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          1,
          from_lovelace(proceed_fee),
          get_script_address(),
        )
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

test spend_fails_on_piggyback_non_stt_script_input() fail {
  // Item 4: `own_input` (0, 1) has no STT while sibling script input (0, 2) holds the STT
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          1,
          from_lovelace(proceed_fee),
          get_script_address(),
        )
      |> tx_in_inline_datum(True, datum_in)
      |> tx_in(True, mock_tx_hash(0), 2, get_stt_value(), get_script_address())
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

test spend_fails_when_multiple_stt_inputs_spent() fail {
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_in(True, mock_tx_hash(0), 2, get_stt_value(), get_script_address())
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

// ============================================================================
// 2. `mint` (`Start`) Failures
// ============================================================================

test start_fails_when_mint_quantity_is_two() fail {
  let datum_out = get_datum_start()
  let val_two =
    from_lovelace(proceed_fee) |> add(get_script_hash(), stt_token_name, 2)
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          0,
          from_lovelace(5_000_000),
          get_seller_address(),
        )
      |> tx_out(True, get_script_address(), val_two)
      |> tx_out_inline_datum(True, datum_out)
      |> mint(True, 2, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_multiple_token_names_minted() fail {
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
      |> mint(True, 1, get_script_hash(), "EXTRA")
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_output_sent_to_wallet_address() fail {
  // Item 2: State escape prevention on `Start`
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
      |> tx_out(True, get_other_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_missing_buyer_or_seller_signature() fail {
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
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_not_funded_by_seller() fail {
  let datum_out = get_datum_start()
  let mock_tx =
    mocktail_tx()
      |> tx_in(
          True,
          mock_tx_hash(0),
          0,
          from_lovelace(5_000_000),
          get_buyer_address(),
        )
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_lovelace_or_proceed_invalid() fail {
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
      |> tx_out(
          True,
          get_script_address(),
          get_stt_value_with_lovelace(proceed_fee - 1),
        )
      |> tx_out_inline_datum(True, datum_out)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_workflow_incoming_is_not_none() fail {
  let datum_active = get_datum_task1()
  let datum_bad = BpmnEnactDatum { ..datum_active, artifactCid: None }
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
      |> tx_out_inline_datum(True, datum_bad)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_workflow_outgoing_is_none() fail {
  let base = get_datum_start()
  let wf_no_out =
    NodeState { current: mock_key_hash(0), incoming: None, outgoing: None }
  let datum_bad = BpmnEnactDatum { ..base, workflow: wf_no_out }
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
      |> tx_out_inline_datum(True, datum_bad)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

test start_fails_when_initial_artifact_cid_is_some() fail {
  // Item 6: `Start` requires `datum.artifactCid == None`
  let base = get_datum_start()
  let datum_bad =
    BpmnEnactDatum { ..base, artifactCid: Some(generate_artifact_cid(0)) }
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
      |> tx_out_inline_datum(True, datum_bad)
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.mint(Start, get_script_hash(), mock_tx)
}

// ============================================================================
// 3. `spend` (`Task`) Failures
// ============================================================================

test task_fails_when_output_sent_to_wallet_address() fail {
  // Item 2: State escape prevention on `Task`
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_other_address(), get_stt_value())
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

test task_fails_when_continuing_stt_missing() fail {
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), from_lovelace(proceed_fee))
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

test task_fails_when_missing_buyer_signature() fail {
  let datum_in = get_datum_start()
  let datum_out = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Task,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test task_fails_when_missing_seller_signature() fail {
  let datum_in = get_datum_start()
  let datum_out = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_out)
      |> required_signer_hash(True, get_buyer_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Task,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test task_fails_on_invalid_workflow_jump() fail {
  // Node 1 only connects to Node 2, so jumping 1 -> 3 fails
  let datum_in = get_datum_task1()
  let datum_out = get_datum_end()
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

test task_fails_on_invalid_new_or_old_artifact_cid() fail {
  let datum_in = get_datum_task1()
  let base_out = get_datum_task2()
  let short_cid = bytearray.from_int_big_endian(1, 31)
  let datum_out = BpmnEnactDatum { ..base_out, artifactCid: Some(short_cid) }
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

test task_fails_when_old_artifact_cid_corrupted() fail {
  let base_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let long_cid = bytearray.from_int_big_endian(1, 65)
  let datum_in = BpmnEnactDatum { ..base_in, artifactCid: Some(long_cid) }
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

test task_fails_when_immutable_datum_fields_mutated() fail {
  let datum_in = get_datum_task1()
  let base_out = get_datum_task2()
  let datum_out = BpmnEnactDatum { ..base_out, buyer: get_other_pkh() }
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

test task_fails_when_third_party_or_bpmn_hash_mutated() fail {
  let datum_in = get_datum_task1()
  let base_out = get_datum_task2()
  let datum_out =
    BpmnEnactDatum {
      ..base_out,
      thirdParty: [get_other_pkh()],
      hashBpmn: mock_key_hash(123),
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

test task_fails_when_lovelace_changed() fail {
  let datum_in = get_datum_task1()
  let datum_out = get_datum_task2()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(
          True,
          get_script_address(),
          get_stt_value_with_lovelace(proceed_fee + 1_000_000),
        )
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

// ============================================================================
// 4. `Uncompensated` (`spend` & `mint` Burn) Failures
// ============================================================================

test uncompensated_fails_when_workflow_not_terminal() fail {
  let datum_in = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Uncompensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test uncompensated_fails_when_continuing_stt_output_exists() fail {
  let datum_in = get_datum_end()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_script_address(), get_stt_value())
      |> tx_out_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Uncompensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test uncompensated_fails_when_seller_underpaid_or_missing_sig() fail {
  let datum_in = get_datum_end()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee - 1))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Uncompensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test termination_mint_fails_when_not_burning_negative_one() fail {
  // Item 1: `mint` termination branch only accepts `quantity == -1`
  let mock_tx =
    mocktail_tx()
      |> mint(True, 1, get_script_hash(), stt_token_name)
      |> complete()

  validatorv2.enact_bpmn.mint(Uncompensated, get_script_hash(), mock_tx)
}

// ============================================================================
// 5. `Compensated` Failures
// ============================================================================

test compensated_fails_on_initial_state_right_after_start() fail {
  // Item 3: `Compensated` requires `workflow.incoming != None`
  let datum_in = get_datum_start()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Compensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test compensated_fails_when_missing_buyer_signature() fail {
  let datum_in = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Compensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test compensated_fails_when_seller_underpaid() fail {
  let datum_in = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee - 1))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Compensated,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

// ============================================================================
// 6. `InitRefund` Failures
// ============================================================================

test init_refund_fails_mid_workflow_after_task_started() fail {
  // Item 3: Seller cannot unilaterally refund once a task has executed (`incoming != None`)
  let datum_in = get_datum_task1()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    InitRefund,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test init_refund_fails_without_seller_signature() fail {
  let datum_in = get_datum_start()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_buyer_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    InitRefund,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test init_refund_fails_when_refund_underpaid() fail {
  let datum_in = get_datum_start()
  let mock_tx =
    mocktail_tx()
      |> tx_in(True, mock_tx_hash(0), 1, get_stt_value(), get_script_address())
      |> tx_in_inline_datum(True, datum_in)
      |> tx_out(True, get_seller_address(), from_lovelace(proceed_fee - 1))
      |> mint(True, -1, get_script_hash(), stt_token_name)
      |> required_signer_hash(True, get_seller_pkh())
      |> complete()

  validatorv2.enact_bpmn.spend(
    Some(datum_in),
    InitRefund,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

// ============================================================================
// 7. Unhandled / Cross-Purpose Redeemers (`Enrich`, `Start` in spend, `Task` in mint)
// ============================================================================

test spend_fails_on_start_or_enrich_redeemer() fail {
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
    Enrich,
    mock_utxo_ref(0, 1),
    mock_tx,
  ) || validatorv2.enact_bpmn.spend(
    Some(datum_in),
    Start,
    mock_utxo_ref(0, 1),
    mock_tx,
  )
}

test mint_fails_on_task_or_enrich_redeemer() fail {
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

  validatorv2.enact_bpmn.mint(Task, get_script_hash(), mock_tx) || validatorv2.enact_bpmn.mint(
    Enrich,
    get_script_hash(),
    mock_tx,
  )
}
