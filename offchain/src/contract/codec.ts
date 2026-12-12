import { deserializeDatum, mConStr, mConStr0 } from "@meshsdk/core";
import {
  decodeOption,
  encodeOptionBytes,
  encodeOptionList,
  readBytes,
  readConstructor,
  readInt,
  readList,
} from "./helpers/plutusData.js";
import { encodeIpfsCid, ensureHexHash, PKH_BYTES } from "./helpers/primitives.js";
import {
  type BpmnEnactDatum,
  type BpmnEnactDatumData,
  ENACT_ACTION_INDEX,
  type EnactAction,
  type EnactActionData,
  type MOption,
  type NodeState,
  type NodeStateData,
} from "./types.js";

/**
 * Encodes a `NodeState` into Mesh Plutus Data (`ConStr0([current, Option<List>, Option<List>])`).
 */
export function encodeNodeState(state: NodeState): NodeStateData {
  return mConStr0([
    ensureHexHash(state.current, "workflow.current"),
    encodeOptionList(state.incoming),
    encodeOptionList(state.outgoing),
  ]);
}

/**
 * Encodes a `BpmnEnactDatum` into Mesh Plutus Data (`ConStr0`, 7 fields).
 */
export function encodeBpmnEnactDatum(datum: BpmnEnactDatum): BpmnEnactDatumData {
  const buyer = ensureHexHash(datum.buyer, "buyer", PKH_BYTES);
  const seller = ensureHexHash(datum.seller, "seller", PKH_BYTES);
  const thirdParty = datum.thirdParty.map((pkh, idx) =>
    ensureHexHash(pkh, `thirdParty[${idx}]`, PKH_BYTES),
  );
  const workflow = encodeNodeState(datum.workflow);
  const artifactCid: MOption<string> = encodeOptionBytes(
    datum.artifactCid !== undefined ? encodeIpfsCid(datum.artifactCid) : undefined,
  );
  const hashBpmn = ensureHexHash(datum.hashBpmn, "hashBpmn");

  if (datum.proceed < 0n) {
    throw new Error(`Invalid proceed: expected non-negative bigint, got ${datum.proceed}`);
  }

  return mConStr0([buyer, seller, thirdParty, workflow, artifactCid, hashBpmn, datum.proceed]);
}

/**
 * Encodes an `EnactActions` redeemer into Mesh Plutus Data (`ConStr(index, [])`).
 */
export function encodeEnactAction(action: EnactAction): EnactActionData {
  const index = ENACT_ACTION_INDEX[action];
  if (index === undefined) {
    throw new Error(`Unknown EnactAction: "${String(action)}"`);
  }
  return mConStr(index, []);
}

function decodeNodeStateFromJson(raw: unknown): NodeState {
  const { index, fields } = readConstructor(raw, "NodeState");
  if (index !== 0 || fields.length !== 3) {
    throw new Error(
      `Invalid NodeState: expected constructor 0 with 3 fields, got constructor ${index} with ${fields.length} fields`,
    );
  }
  const current = readBytes(fields[0], "NodeState.current");
  const incoming = decodeOption(fields[1], "NodeState.incoming", (v) =>
    readList(v, "NodeState.incoming").map((item, i) => readBytes(item, `NodeState.incoming[${i}]`)),
  );
  const outgoing = decodeOption(fields[2], "NodeState.outgoing", (v) =>
    readList(v, "NodeState.outgoing").map((item, i) => readBytes(item, `NodeState.outgoing[${i}]`)),
  );

  return {
    current,
    ...(incoming !== undefined ? { incoming } : {}),
    ...(outgoing !== undefined ? { outgoing } : {}),
  };
}

/**
 * Decodes a `NodeState` from a Plutus Data CBOR hex string.
 */
export function decodeNodeState(cborHex: string): NodeState {
  return decodeNodeStateFromJson(deserializeDatum(cborHex));
}

/**
 * Decodes a `BpmnEnactDatum` from a Plutus Data CBOR hex string.
 */
export function decodeBpmnEnactDatum(cborHex: string): BpmnEnactDatum {
  const { index, fields } = readConstructor(deserializeDatum(cborHex), "BpmnEnactDatum");
  if (index !== 0 || fields.length !== 7) {
    throw new Error(
      `Invalid BpmnEnactDatum: expected constructor 0 with 7 fields, got constructor ${index} with ${fields.length} fields`,
    );
  }

  const buyer = ensureHexHash(readBytes(fields[0], "BpmnEnactDatum.buyer"), "buyer", PKH_BYTES);
  const seller = ensureHexHash(readBytes(fields[1], "BpmnEnactDatum.seller"), "seller", PKH_BYTES);
  const thirdParty = readList(fields[2], "BpmnEnactDatum.thirdParty").map((item, i) =>
    ensureHexHash(readBytes(item, `thirdParty[${i}]`), `thirdParty[${i}]`, PKH_BYTES),
  );
  const workflow = decodeNodeStateFromJson(fields[3]);
  const artifactCid = decodeOption(fields[4], "BpmnEnactDatum.artifactCid", (v) =>
    readBytes(v, "BpmnEnactDatum.artifactCid"),
  );
  const hashBpmn = readBytes(fields[5], "BpmnEnactDatum.hashBpmn");
  const proceed = readInt(fields[6], "BpmnEnactDatum.proceed");

  return {
    buyer,
    seller,
    thirdParty,
    workflow,
    ...(artifactCid !== undefined ? { artifactCid } : {}),
    hashBpmn,
    proceed,
  };
}

/**
 * Mirrors `is_next_task_valid` in `lib/helper/helper.ak`:
 * - `oldTask.outgoing` must be `Some` and contain `newTask.current`
 * - `newTask.incoming` must be `Some` and contain `oldTask.current`
 */
export function isNextTaskValid(oldTask: NodeState, newTask: NodeState): boolean {
  if (!oldTask.outgoing || !newTask.incoming) {
    return false;
  }
  const oldCurrent = ensureHexHash(oldTask.current, "oldTask.current");
  const newCurrent = ensureHexHash(newTask.current, "newTask.current");
  const oldOutgoing = oldTask.outgoing.map((h) => ensureHexHash(h, "oldTask.outgoing"));
  const newIncoming = newTask.incoming.map((h) => ensureHexHash(h, "newTask.incoming"));
  return oldOutgoing.includes(newCurrent) && newIncoming.includes(oldCurrent);
}
