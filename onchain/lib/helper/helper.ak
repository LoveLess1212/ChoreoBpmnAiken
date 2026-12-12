use aiken/builtin.{length_of_bytearray}
use aiken/collection/list
use cardano/address.{Address, VerificationKey}
use cardano/assets.{PolicyId, Value, lovelace_of, merge, policies, zero}
use cardano/transaction.{Input, Output}
use constant/typev2.{NodeState}
use constant/value.{proceed_fee}

pub fn get_all_value_to(outputs: List<Output>, address: ByteArray) -> Value {
  list.foldr(
    outputs,
    zero,
    fn(output, acc_value) {
      if output.address.payment_credential == VerificationKey(address) {
        merge(acc_value, output.value)
      } else {
        acc_value
      }
    },
  )
}

pub fn is_valid_ipfs_cid(cid: Option<ByteArray>) -> Bool {
  // Basic checks you might want:
  expect Some(cid) = cid
  let length = length_of_bytearray(cid)
  and {
    length >= 32,
    // Minimum reasonable length
    length <= 64,
  }
  // Maximum reasonable length
  // Not empty
}

pub fn is_valid_proceed_transition(
  input_proceed: Int,
  output_proceed: Int,
  input_value: Value,
  output_value: Value,
) -> Bool {
  and {
    input_proceed == proceed_fee,
    output_proceed == proceed_fee,
    lovelace_of(input_value) == proceed_fee,
    lovelace_of(output_value) == proceed_fee,
  }
}

pub fn is_next_task_valid(old_task: NodeState, new_task: NodeState) -> Bool {
  let old_current = old_task.current
  expect Some(old_outgoing) = old_task.outgoing

  let new_current = new_task.current
  expect Some(new_incoming) = new_task.incoming

  // trace @"old_current": old_current
  // trace @"old_outgoing": old_outgoing
  // trace @"new_current": new_current
  // trace @"new_incoming": new_incoming
  // Extract from Option
  let is_valid = and {
      list.has(old_outgoing, new_current),
      list.has(new_incoming, old_current),
    }

  is_valid
}

pub fn any_payment_to(
  outputs: List<Output>,
  address: ByteArray,
) -> Option<Output> {
  list.find(
    outputs,
    fn(output) { output.address.payment_credential == VerificationKey(address) },
  )
}

pub fn any_input_from(inputs: List<Input>, address: ByteArray) -> Bool {
  list.any(
    inputs,
    fn(input) {
      input.output.address.payment_credential == VerificationKey(address)
    },
  )
}

pub fn input_with_policy(inputs: List<Input>, policy: PolicyId) -> Option<Input> {
  list.find(
    inputs,
    fn(input) { list.has(policies(input.output.value), policy) },
  )
}

pub fn inputs_with_policy(inputs: List<Input>, policy: PolicyId) -> List<Input> {
  list.filter(
    inputs,
    fn(input) { list.has(policies(input.output.value), policy) },
  )
}

pub fn output_with_policy(
  outputs: List<Output>,
  policy: PolicyId,
) -> Option<Output> {
  list.find(outputs, fn(output) { list.has(policies(output.value), policy) })
}

pub fn outputs_with_policy(
  outputs: List<Output>,
  policy: PolicyId,
) -> List<Output> {
  list.filter(outputs, fn(output) { list.has(policies(output.value), policy) })
}
