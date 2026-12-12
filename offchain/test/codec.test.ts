import { describe, expect, it } from "vitest";
import { serializeData, type Utxo } from "@meshsdk/core";
import {
  ENACT_ACTION_INDEX,
  PROCEED_FEE,
  decodeBpmnEnactDatum,
  decodeIpfsCidToUtf8,
  decodeNodeState,
  deriveSttAssetName,
  encodeBpmnEnactDatum,
  encodeEnactAction,
  encodeIpfsCid,
  encodeNodeState,
  ensureHexHash,
  enterpriseAddressFromPubKeyHash,
  extractSttFromUtxo,
  getEnactBpmnBlueprint,
  hashIdentifier,
  isNextTaskValid,
  resolvePubKeyHash,
  type BpmnEnactDatum,
  type NodeState,
} from "../src/index.js";

const EXPECTED_SCRIPT_HASH =
  "1644ff96c7b4a1889666772dfe8b83ac3cd5b16c091047d5b7fa80df";

const BUYER_PKH = "11".repeat(28);
const SELLER_PKH = "22".repeat(28);
const THIRD_PARTY_PKH = "33".repeat(28);
const HASH_BPMN = hashIdentifier("choreo-order-to-cash-v1");
const TASK_START = hashIdentifier("StartEvent_1");
const TASK_1 = hashIdentifier("Task_PlaceOrder");
const TASK_2 = hashIdentifier("Task_ShipGoods");
const TASK_END = hashIdentifier("EndEvent_1");

// Valid 46-byte CIDv0 and 59-byte CIDv1
const VALID_CID_V0 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const VALID_CID_V1 =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

describe("blueprint.ts", () => {
  it("loads validatorv2.enact_bpmn from onchain/plutus.json with matching hash and addresses", () => {
    const preprod = getEnactBpmnBlueprint("preprod");
    expect(preprod.policyId).toBe(EXPECTED_SCRIPT_HASH);
    expect(preprod.scriptHash).toBe(EXPECTED_SCRIPT_HASH);
    expect(preprod.script.version).toBe("V3");
    expect(preprod.networkId).toBe(0);
    expect(preprod.scriptAddress.startsWith("addr_test1")).toBe(true);
    expect(PROCEED_FEE).toBe(2_000_000n);

    const mainnet = getEnactBpmnBlueprint("mainnet");
    expect(mainnet.policyId).toBe(EXPECTED_SCRIPT_HASH);
    expect(mainnet.networkId).toBe(1);
    expect(mainnet.scriptAddress.startsWith("addr1")).toBe(true);
  });
});

describe("codec.ts", () => {
  it("encodes EnactActions with exact Aiken constructor indices 0..5", () => {
    expect(ENACT_ACTION_INDEX).toEqual({
      Start: 0,
      Task: 1,
      Compensated: 2,
      Uncompensated: 3,
      InitRefund: 4,
      Enrich: 5,
    });

    expect(encodeEnactAction("Start")).toEqual({ alternative: 0, fields: [] });
    expect(encodeEnactAction("Task")).toEqual({ alternative: 1, fields: [] });
    expect(encodeEnactAction("Compensated")).toEqual({
      alternative: 2,
      fields: [],
    });
    expect(encodeEnactAction("Uncompensated")).toEqual({
      alternative: 3,
      fields: [],
    });
    expect(encodeEnactAction("InitRefund")).toEqual({
      alternative: 4,
      fields: [],
    });
    expect(encodeEnactAction("Enrich")).toEqual({ alternative: 5, fields: [] });
  });

  it("round-trips NodeState across initial, intermediate, and terminal states via CBOR", () => {
    const states: NodeState[] = [
      { current: TASK_START, outgoing: [TASK_1] },
      { current: TASK_1, incoming: [TASK_START], outgoing: [TASK_2, TASK_END] },
      { current: TASK_END, incoming: [TASK_1, TASK_2] },
    ];

    for (const state of states) {
      const encoded = encodeNodeState(state);
      const cborHex = serializeData(encoded, "Mesh");
      expect(decodeNodeState(cborHex)).toEqual(state);
      expect(decodeNodeState(encoded)).toEqual(state);
    }
  });

  it("round-trips BpmnEnactDatum (initial None CID and active Some CID) via CBOR", () => {
    const initDatum: BpmnEnactDatum = {
      buyer: BUYER_PKH,
      seller: SELLER_PKH,
      thirdParty: [],
      workflow: {
        current: TASK_START,
        outgoing: [TASK_1],
      },
      hashBpmn: HASH_BPMN,
      proceed: PROCEED_FEE,
    };

    const initCbor = serializeData(encodeBpmnEnactDatum(initDatum), "Mesh");
    expect(decodeBpmnEnactDatum(initCbor)).toEqual(initDatum);

    const activeDatum: BpmnEnactDatum = {
      buyer: BUYER_PKH,
      seller: SELLER_PKH,
      thirdParty: [THIRD_PARTY_PKH],
      workflow: {
        current: TASK_1,
        incoming: [TASK_START],
        outgoing: [TASK_END],
      },
      artifactCid: encodeIpfsCid(VALID_CID_V0),
      hashBpmn: HASH_BPMN,
      proceed: PROCEED_FEE,
    };

    const activeCbor = serializeData(encodeBpmnEnactDatum(activeDatum), "Mesh");
    const decodedActive = decodeBpmnEnactDatum(activeCbor);
    expect(decodedActive).toEqual(activeDatum);
    expect(decodeIpfsCidToUtf8(decodedActive.artifactCid!)).toBe(VALID_CID_V0);
  });

  it("validates IPFS CID byte lengths [32..64] for UTF-8 and raw hex", () => {
    const cidV0Hex = encodeIpfsCid(VALID_CID_V0);
    expect(cidV0Hex.length / 2).toBe(46);
    expect(decodeIpfsCidToUtf8(cidV0Hex)).toBe(VALID_CID_V0);

    const cidV1Hex = encodeIpfsCid(VALID_CID_V1);
    expect(cidV1Hex.length / 2).toBe(59);
    expect(decodeIpfsCidToUtf8(cidV1Hex)).toBe(VALID_CID_V1);

    // Boundary raw hex: 32 bytes and 64 bytes
    const hex32 = "ab".repeat(32);
    const hex64 = "cd".repeat(64);
    expect(encodeIpfsCid(hex32)).toBe(hex32);
    expect(encodeIpfsCid(hex64)).toBe(hex64);
    expect(encodeIpfsCid(`0x${hex32}`)).toBe(hex32);

    // Out-of-bounds lengths must fail
    expect(() => encodeIpfsCid("")).toThrow(/empty/i);
    expect(() => encodeIpfsCid("a".repeat(31))).toThrow(/\[32\.\.64\]/);
    expect(() => encodeIpfsCid("a".repeat(65))).toThrow(/\[32\.\.64\]/);
    expect(() => encodeIpfsCid(`0x${"aa".repeat(31)}`)).toThrow(/\[32\.\.64\]/);
    expect(() => encodeIpfsCid(`0x${"aa".repeat(65)}`)).toThrow(/\[32\.\.64\]/);
  });

  it("validates BPMN workflow task transitions via isNextTaskValid", () => {
    const start: NodeState = { current: TASK_START, outgoing: [TASK_1] };
    const t1: NodeState = {
      current: TASK_1,
      incoming: [TASK_START],
      outgoing: [TASK_END],
    };
    const end: NodeState = { current: TASK_END, incoming: [TASK_1] };

    expect(isNextTaskValid(start, t1)).toBe(true);
    expect(isNextTaskValid(t1, end)).toBe(true);

    // Skipping a node
    expect(isNextTaskValid(start, end)).toBe(false);
    // Missing incoming
    expect(isNextTaskValid(start, { current: TASK_1, outgoing: [TASK_END] })).toBe(
      false,
    );
    // Transitioning out of terminal node
    expect(isNextTaskValid(end, t1)).toBe(false);
  });

  it("derives deterministic <= 32-byte STT asset names", () => {
    const shortName = deriveSttAssetName({ caseId: "case-001" });
    expect(Buffer.from(shortName, "hex").toString("utf8")).toBe("case-001");
    expect(shortName.length / 2).toBeLessThanOrEqual(32);

    const longCaseId = "bpmn-case-identifier-that-exceeds-thirty-two-bytes-in-utf8";
    const longName = deriveSttAssetName({ caseId: longCaseId });
    expect(longName.length / 2).toBe(32);
    expect(longName).toBe(hashIdentifier(longCaseId));

    const seeded = deriveSttAssetName({
      seedUtxo: { txHash: "aa".repeat(32), outputIndex: 0 },
    });
    expect(seeded.length / 2).toBe(32);

    expect(() =>
      deriveSttAssetName({ customAssetName: "x".repeat(33) }),
    ).toThrow(/1\.\.32 bytes/);
  });

  it("extracts exact single STT from UTxO and rejects missing or malformed STT", () => {
    const { policyId, scriptAddress } = getEnactBpmnBlueprint("preprod");
    const assetNameHex = deriveSttAssetName({ caseId: "case-stt" });
    const unit = `${policyId}${assetNameHex}`;

    const validUtxo: Utxo = {
      txHash: "aa".repeat(32),
      outputIndex: 0,
      address: scriptAddress,
      value: { lovelace: PROCEED_FEE, [unit]: 1n },
    };
    expect(extractSttFromUtxo(validUtxo, policyId)).toEqual({
      policyId,
      assetNameHex,
      unit,
    });

    const missingSttUtxo: Utxo = {
      ...validUtxo,
      value: { lovelace: PROCEED_FEE },
    };
    expect(() => extractSttFromUtxo(missingSttUtxo, policyId)).toThrow(
      /Expected exactly 1 STT/,
    );

    const badQtyUtxo: Utxo = {
      ...validUtxo,
      value: { lovelace: PROCEED_FEE, [unit]: 2n },
    };
    expect(() => extractSttFromUtxo(badQtyUtxo, policyId)).toThrow(
      /Expected STT quantity 1n/,
    );
  });

  it("resolves enterprise addresses and hex hashes consistently", () => {
    const addr = enterpriseAddressFromPubKeyHash(SELLER_PKH, "preprod");
    expect(addr.startsWith("addr_test1v")).toBe(true);
    expect(resolvePubKeyHash(addr)).toBe(SELLER_PKH);
    expect(resolvePubKeyHash(SELLER_PKH)).toBe(SELLER_PKH);
    expect(() => ensureHexHash("abc", "test")).toThrow(/even-length hex/);
  });
});
