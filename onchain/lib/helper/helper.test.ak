use aiken/fuzz
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{Value, add, from_lovelace, merge, zero}
use cardano/transaction.{Input, NoDatum, Output}
use constant/typev2.{NodeState}
use constant/value.{proceed_fee}
use helper/helper.{
  any_input_from, any_payment_to, get_all_value_to, input_with_policy,
  inputs_with_policy, is_next_task_valid, is_valid_ipfs_cid,
  is_valid_proceed_transition, output_with_policy, outputs_with_policy,
}
use helper/test_helper.{
  get_buyer_address, get_nth_workflow, get_script_address, get_script_hash,
  get_seller_address, get_seller_pkh, get_seller_staked_address, get_stt_value,
}
use mocktail/virgin_key_hash.{mock_key_hash}
use mocktail/virgin_output_reference.{mock_utxo_ref}

fn mock_output(addr: Address, val: Value) -> Output {
  Output { address: addr, value: val, datum: NoDatum, reference_script: None }
}

fn mock_input(idx: Int, addr: Address, val: Value) -> Input {
  Input {
    output_reference: mock_utxo_ref(0, idx),
    output: mock_output(addr, val),
  }
}

// ============================================================================
// 1. `get_all_value_to`
// ============================================================================

test get_all_value_to_matches_single_and_multiple_outputs() {
  let val_1 = from_lovelace(2_000_000)
  let val_2 = add(from_lovelace(3_500_000), #"deadbeef", "TOKEN", 10)
  let val_other = from_lovelace(99_000_000)

  let outputs =
    [
      mock_output(get_seller_address(), val_1),
      mock_output(get_buyer_address(), val_other),
      mock_output(get_seller_staked_address(), val_2),
    ]

  get_all_value_to(outputs, get_seller_pkh()) == merge(val_1, val_2)
}

test get_all_value_to_ignores_script_credential_with_same_bytes() {
  let hash_bytes: ByteArray = #"aabbccdd"
  let script_addr =
    Address { payment_credential: Script(hash_bytes), stake_credential: None }

  let outputs = [mock_output(script_addr, from_lovelace(5_000_000))]

  get_all_value_to(outputs, hash_bytes) == zero
}

test get_all_value_to_returns_zero_when_no_match_or_empty() {
  let no_match =
    get_all_value_to(
      [mock_output(get_buyer_address(), from_lovelace(1_000_000))],
      get_seller_pkh(),
    )
  let empty_list = get_all_value_to([], get_seller_pkh())

  and {
    no_match == zero,
    empty_list == zero,
  }
}

// ============================================================================
// 2. `is_valid_ipfs_cid`
// ============================================================================

test is_valid_ipfs_cid_boundary_lengths() {
  let cid_31 = bytearray.from_int_big_endian(1, 31)
  let cid_32 = bytearray.from_int_big_endian(1, 32)
  let cid_46 = bytearray.from_int_big_endian(1, 46)
  let cid_64 = bytearray.from_int_big_endian(1, 64)
  let cid_65 = bytearray.from_int_big_endian(1, 65)

  and {
    !is_valid_ipfs_cid(Some(#"")),
    !is_valid_ipfs_cid(Some(cid_31)),
    is_valid_ipfs_cid(Some(cid_32)),
    is_valid_ipfs_cid(Some(cid_46)),
    is_valid_ipfs_cid(Some(cid_64)),
    !is_valid_ipfs_cid(Some(cid_65)),
  }
}

test is_valid_ipfs_cid_none_fails() fail {
  is_valid_ipfs_cid(None)
}

test prop_is_valid_ipfs_cid_valid_range(
  cid via fuzz.bytearray_between(32, 64),
) {
  is_valid_ipfs_cid(Some(cid))
}

// ============================================================================
// 3. `is_valid_proceed_transition`
// ============================================================================

test is_valid_proceed_transition_accepts_exact_fee_with_or_without_tokens() {
  let plain_val: Value = from_lovelace(proceed_fee)
  let token_val: Value = get_stt_value()

  and {
    is_valid_proceed_transition(proceed_fee, proceed_fee, plain_val, plain_val),
    is_valid_proceed_transition(proceed_fee, proceed_fee, token_val, token_val),
  }
}

test is_valid_proceed_transition_rejects_mismatched_proceed_or_lovelace() {
  let valid_val: Value = from_lovelace(proceed_fee)
  let low_val: Value = from_lovelace(proceed_fee - 1)
  let high_val: Value = from_lovelace(proceed_fee + 1)

  and {
    !is_valid_proceed_transition(
      proceed_fee - 1,
      proceed_fee,
      valid_val,
      valid_val,
    ),
    !is_valid_proceed_transition(
      proceed_fee + 1,
      proceed_fee,
      valid_val,
      valid_val,
    ),
    !is_valid_proceed_transition(
      proceed_fee,
      proceed_fee - 1,
      valid_val,
      valid_val,
    ),
    !is_valid_proceed_transition(
      proceed_fee,
      proceed_fee + 1,
      valid_val,
      valid_val,
    ),
    !is_valid_proceed_transition(proceed_fee, proceed_fee, low_val, valid_val),
    !is_valid_proceed_transition(proceed_fee, proceed_fee, high_val, valid_val),
    !is_valid_proceed_transition(proceed_fee, proceed_fee, valid_val, low_val),
    !is_valid_proceed_transition(proceed_fee, proceed_fee, valid_val, high_val),
  }
}

// ============================================================================
// 4. `is_next_task_valid`
// ============================================================================

test is_next_task_valid_linear_and_branching() {
  let n0 = get_nth_workflow(0, False)
  let n1 = get_nth_workflow(1, False)
  let n2 = get_nth_workflow(2, False)
  let n3_end = get_nth_workflow(3, True)

  let broken_forward =
    NodeState {
      current: mock_key_hash(99),
      incoming: Some([n0.current]),
      outgoing: Some([mock_key_hash(100)]),
    }
  let broken_backward =
    NodeState {
      current: n1.current,
      incoming: Some([mock_key_hash(99)]),
      outgoing: Some([mock_key_hash(2)]),
    }

  and {
    // Valid transitions (including branch skip 0 -> 2 since even nodes connect to n+1 and n+2)
    is_next_task_valid(n0, n1),
    is_next_task_valid(n0, n2),
    is_next_task_valid(n1, n2),
    is_next_task_valid(n2, n3_end),
    // Invalid skip 1 -> 3 (n1 only connects to n2) and reverse 2 -> 1
    !is_next_task_valid(n1, n3_end),
    !is_next_task_valid(n2, n1),
    // One-sided links
    !is_next_task_valid(n0, broken_forward),
    !is_next_task_valid(n0, broken_backward),
  }
}

test is_next_task_valid_fails_when_old_outgoing_none() fail {
  is_next_task_valid(get_nth_workflow(3, True), get_nth_workflow(4, True))
}

test is_next_task_valid_fails_when_new_incoming_none() fail {
  is_next_task_valid(get_nth_workflow(0, False), get_nth_workflow(0, False))
}

test prop_is_next_task_valid(n: Int via fuzz.int_between(0, 100)) {
  let old_task = get_nth_workflow(n, False)
  let new_task = get_nth_workflow(n + 1, False)
  is_next_task_valid(old_task, new_task)
}

// ============================================================================
// 5. `any_payment_to`, `any_input_from` & Policy Lookup Helpers
// ============================================================================

test payment_and_input_address_helpers() {
  let seller_pkh = get_seller_pkh()
  let impostor_script =
    Address { payment_credential: Script(seller_pkh), stake_credential: None }

  let seller_out = mock_output(get_seller_address(), from_lovelace(proceed_fee))
  let buyer_out = mock_output(get_buyer_address(), from_lovelace(proceed_fee))
  let script_out = mock_output(impostor_script, from_lovelace(proceed_fee))

  let seller_in =
    mock_input(1, get_seller_staked_address(), from_lovelace(5_000_000))
  let buyer_in = mock_input(2, get_buyer_address(), from_lovelace(5_000_000))
  let script_in = mock_input(3, impostor_script, from_lovelace(5_000_000))

  and {
    any_payment_to([buyer_out, seller_out], seller_pkh) == Some(seller_out),
    any_payment_to([buyer_out, script_out], seller_pkh) == None,
    any_payment_to([], seller_pkh) == None,
    any_input_from([buyer_in, seller_in], seller_pkh),
    !any_input_from([buyer_in, script_in], seller_pkh),
    !any_input_from([], seller_pkh),
  }
}

test policy_lookup_and_filter_helpers() {
  let policy = get_script_hash()
  let plain_out = mock_output(get_script_address(), from_lovelace(proceed_fee))
  let stt_out_1 = mock_output(get_script_address(), get_stt_value())
  let stt_out_2 = mock_output(get_seller_address(), get_stt_value())

  let plain_in = mock_input(1, get_seller_address(), from_lovelace(5_000_000))
  let stt_in_1 = mock_input(2, get_script_address(), get_stt_value())
  let stt_in_2 = mock_input(3, get_script_address(), get_stt_value())

  and {
    output_with_policy([plain_out], policy) == None,
    outputs_with_policy([plain_out], policy) == [],
    output_with_policy([plain_out, stt_out_1], policy) == Some(stt_out_1),
    outputs_with_policy([stt_out_1, stt_out_2], policy) == [
      stt_out_1,
      stt_out_2,
    ],
    input_with_policy([plain_in], policy) == None,
    inputs_with_policy([plain_in], policy) == [],
    input_with_policy([plain_in, stt_in_1], policy) == Some(stt_in_1),
    inputs_with_policy([stt_in_1, stt_in_2], policy) == [stt_in_1, stt_in_2],
  }
}
