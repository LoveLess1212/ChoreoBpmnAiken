use aiken/builtin.{mod_integer}
use aiken/primitive/bytearray
use cardano/address.{Address}
use cardano/assets.{PolicyId, Value, add, from_lovelace}
use constant/typev2.{BpmnEnactDatum, NodeState}
use constant/value.{proceed_fee}
use mocktail/virgin_address.{mock_pub_key_address, mock_script_address}
use mocktail/virgin_key_hash.{
  mock_key_hash, mock_pub_key_hash, mock_script_hash, mock_stake_key_hash,
}

pub const stt_token_name: ByteArray = "BPMN_STT"

pub fn get_script_hash() -> PolicyId {
  mock_script_hash(1)
}

pub fn get_script_address() -> Address {
  mock_script_address(1, None)
}

pub fn get_buyer_pkh() -> ByteArray {
  mock_pub_key_hash(1)
}

pub fn get_seller_pkh() -> ByteArray {
  mock_pub_key_hash(2)
}

pub fn get_third_party_pkh() -> ByteArray {
  mock_pub_key_hash(3)
}

pub fn get_other_pkh() -> ByteArray {
  mock_pub_key_hash(4)
}

pub fn get_buyer_address() -> Address {
  mock_pub_key_address(1, None)
}

pub fn get_seller_address() -> Address {
  mock_pub_key_address(2, None)
}

pub fn get_seller_staked_address() -> Address {
  mock_pub_key_address(2, None)
    |> address.with_delegation_key(mock_stake_key_hash(2))
}

pub fn get_other_address() -> Address {
  mock_pub_key_address(4, None)
}

pub fn get_stt_value() -> Value {
  from_lovelace(proceed_fee)
    |> add(get_script_hash(), stt_token_name, 1)
}

pub fn get_stt_value_with_lovelace(lovelace: Int) -> Value {
  from_lovelace(lovelace)
    |> add(get_script_hash(), stt_token_name, 1)
}

pub fn generate_artifact_cid(seed: Int) -> ByteArray {
  // 42-byte base + 1-byte seed = 43 bytes (valid 32..64 byte range)
  let base_cid =
    #"516d546573744369643132333435363738393061626364656631323334353637383930616263646566"
  let seed_hex =
    if seed == 0 {
      #"30"
    } else if seed == 1 {
      #"31"
    } else if seed == 2 {
      #"32"
    } else if seed == 3 {
      #"33"
    } else {
      #"39"
    }
  bytearray.concat(base_cid, seed_hex)
}

pub fn get_nth_workflow(n: Int, end: Bool) -> NodeState {
  NodeState {
    current: mock_key_hash(n),
    incoming: if n == 0 {
      None
    } else if mod_integer(n, 2) == 0 {
      Some([mock_key_hash(n - 2), mock_key_hash(n - 1)])
    } else {
      Some([mock_key_hash(n - 1)])
    },
    outgoing: if end {
      None
    } else if mod_integer(n, 2) == 0 {
      Some([mock_key_hash(n + 1), mock_key_hash(n + 2)])
    } else {
      Some([mock_key_hash(n + 1)])
    },
  }
}

pub fn get_datum_start() -> BpmnEnactDatum {
  BpmnEnactDatum {
    buyer: get_buyer_pkh(),
    seller: get_seller_pkh(),
    thirdParty: [get_third_party_pkh()],
    workflow: get_nth_workflow(0, False),
    artifactCid: None,
    hashBpmn: mock_key_hash(99),
    proceed: proceed_fee,
  }
}

pub fn get_datum_task1() -> BpmnEnactDatum {
  BpmnEnactDatum {
    buyer: get_buyer_pkh(),
    seller: get_seller_pkh(),
    thirdParty: [get_third_party_pkh()],
    workflow: get_nth_workflow(1, False),
    artifactCid: Some(generate_artifact_cid(1)),
    hashBpmn: mock_key_hash(99),
    proceed: proceed_fee,
  }
}

pub fn get_datum_task2() -> BpmnEnactDatum {
  BpmnEnactDatum {
    buyer: get_buyer_pkh(),
    seller: get_seller_pkh(),
    thirdParty: [get_third_party_pkh()],
    workflow: get_nth_workflow(2, False),
    artifactCid: Some(generate_artifact_cid(2)),
    hashBpmn: mock_key_hash(99),
    proceed: proceed_fee,
  }
}

pub fn get_datum_end() -> BpmnEnactDatum {
  BpmnEnactDatum {
    buyer: get_buyer_pkh(),
    seller: get_seller_pkh(),
    thirdParty: [get_third_party_pkh()],
    workflow: get_nth_workflow(3, True),
    artifactCid: Some(generate_artifact_cid(3)),
    hashBpmn: mock_key_hash(99),
    proceed: proceed_fee,
  }
}
