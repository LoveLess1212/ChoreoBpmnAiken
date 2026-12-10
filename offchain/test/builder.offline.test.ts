import { describe, expect, it } from "vitest";
import { MeshWallet, type PayerSnapshotInput, type Utxo } from "@meshsdk/core";
import {
  EnactBpmnContract,
  PROCEED_FEE,
  decodeBpmnEnactDatum,
  decodeIpfsCidToUtf8,
  enterpriseAddressFromPubKeyHash,
  mergeSignedTxWitnesses,
  partialSignTx,
  resolvePubKeyHash,
  signBuiltTx,
} from "../src/index.js";

// Deterministic test-only mnemonics (never used on mainnet)
const SELLER_MNEMONIC = MeshWallet.brew() as string[];
const BUYER_MNEMONIC = MeshWallet.brew() as string[];

// Use compact hex task IDs in offline tests so the serialized inline datum + STT fits within
// Cardano's min-UTxO threshold for the current on-chain `proceed_fee = 2_000_000` lovelace.
const HASH_BPMN = Buffer.from("bpmn-v2", "utf8").toString("hex");
const NODE_START = Buffer.from("Start", "utf8").toString("hex");
const NODE_TASK_1 = Buffer.from("Task1", "utf8").toString("hex");
const NODE_TASK_2 = Buffer.from("Task2", "utf8").toString("hex");

const CID_STEP_1 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG"; // 46 bytes (CIDv0)
const CID_STEP_2 =
  "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"; // 59 bytes (CIDv1)

function makeSellerPayer(
  sellerAddress: string,
  txHashSeed: string,
): PayerSnapshotInput {
  const utxos: Utxo[] = [
    {
      txHash: txHashSeed.repeat(32),
      outputIndex: 0,
      address: sellerAddress,
      value: { lovelace: 50_000_000n },
    },
    {
      txHash: txHashSeed.repeat(32),
      outputIndex: 1,
      address: sellerAddress,
      value: { lovelace: 10_000_000n },
    },
  ];
  return {
    changeAddress: sellerAddress,
    utxos,
  };
}

describe("EnactBpmnContract offline Plutus V3 evaluation (Scalus)", () => {
  const contract = new EnactBpmnContract({ network: "preprod" });

  const sellerWallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: SELLER_MNEMONIC },
  });
  const buyerWallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: BUYER_MNEMONIC },
  });

  async function getTestAddresses() {
    const sellerAddress = await sellerWallet.getChangeAddress();
    const buyerAddress = await buyerWallet.getChangeAddress();
    return {
      sellerAddress,
      buyerAddress,
      sellerPkh: resolvePubKeyHash(sellerAddress),
      buyerPkh: resolvePubKeyHash(buyerAddress),
    };
  }

  it("evaluates full happy path: Start -> Task 1 -> Task 2 (terminal) -> Uncompensated", async () => {
    const { sellerAddress, buyerAddress, sellerPkh, buyerPkh } =
      await getTestAddresses();

    // 1. Start (genesis mint +1 STT)
    const startRes = await contract.buildStartTx({
      caseId: "case-happy-001",
      buyerAddress,
      sellerAddress,
      workflow: {
        current: NODE_START,
        outgoing: [NODE_TASK_1],
      },
      hashBpmn: HASH_BPMN,
      payer: makeSellerPayer(sellerAddress, "11"),
    });

    expect(startRes.unsignedTxHex.length).toBeGreaterThan(0);
    expect(startRes.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(startRes.sttUnit.startsWith(contract.blueprint.policyId)).toBe(true);
    expect(startRes.requiredSigners).toEqual([sellerPkh, buyerPkh]);
    expect(BigInt(startRes.metrics.feeLovelace)).toBeGreaterThan(0n);
    expect(startRes.metrics.txSizeBytes).toBeGreaterThan(0);
    expect(startRes.metrics.exUnits).toHaveLength(1);
    expect(startRes.metrics.exUnits[0]!.purpose).toBe("mint");
    expect(startRes.metrics.exUnits[0]!.mem).toBeGreaterThan(0);
    expect(startRes.metrics.exUnits[0]!.steps).toBeGreaterThan(0);

    const startStateUtxo = startRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    );
    expect(startStateUtxo).toBeDefined();
    expect(startStateUtxo!.value.lovelace).toBe(PROCEED_FEE);
    expect(startStateUtxo!.value[startRes.sttUnit]).toBe(1n);

    // 2. Task 1 (Start -> Task 1, non-terminal)
    const task1Res = await contract.buildTaskTx({
      utxo: startStateUtxo!,
      sellerAddress,
      workflow: {
        current: NODE_TASK_1,
        incoming: [NODE_START],
        outgoing: [NODE_TASK_2],
      },
      artifactCid: CID_STEP_1,
      payer: makeSellerPayer(sellerAddress, "22"),
    });

    expect(task1Res.sttUnit).toBe(startRes.sttUnit);
    expect(task1Res.metrics.exUnits).toHaveLength(1);
    expect(task1Res.metrics.exUnits[0]!.purpose).toBe("spend");
    expect(task1Res.metrics.exUnits[0]!.mem).toBeGreaterThan(0);
    expect(task1Res.metrics.exUnits[0]!.steps).toBeGreaterThan(0);

    const task1StateUtxo = task1Res.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;
    expect(task1StateUtxo.datum?.type).toBe("inline");
    if (task1StateUtxo.datum?.type === "inline") {
      const decoded = decodeBpmnEnactDatum(task1StateUtxo.datum.data.content);
      expect(decoded.workflow.current).toBe(NODE_TASK_1);
      expect(decodeIpfsCidToUtf8(decoded.artifactCid!)).toBe(CID_STEP_1);
    }

    // 3. Task 2 (Task 1 -> Task 2, terminal node: outgoing = undefined)
    const task2Res = await contract.buildTaskTx({
      utxo: task1StateUtxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_2,
        incoming: [NODE_TASK_1],
      },
      artifactCid: CID_STEP_2,
      payer: makeSellerPayer(sellerAddress, "33"),
    });

    expect(task2Res.metrics.exUnits).toHaveLength(1);
    expect(task2Res.metrics.exUnits[0]!.purpose).toBe("spend");

    const task2StateUtxo = task2Res.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    // 4. Uncompensated (normal termination, spend + burn -1 STT, staked sellerAddress payout)
    const uncompRes = await contract.buildUncompensateTx({
      utxo: task2StateUtxo,
      sellerAddress,
      payer: makeSellerPayer(sellerAddress, "44"),
    });

    expect(uncompRes.sttUnit).toBe(startRes.sttUnit);
    expect(uncompRes.requiredSigners).toEqual([sellerPkh, buyerPkh]);
    const purposes = uncompRes.metrics.exUnits.map((e) => e.purpose).sort();
    expect(purposes).toEqual(["mint", "spend"]);
    for (const unit of uncompRes.metrics.exUnits) {
      expect(unit.mem).toBeGreaterThan(0);
      expect(unit.steps).toBeGreaterThan(0);
    }
    const payoutOutput = uncompRes.builtTx.outputs.find(
      (o) => o.label === "seller_payout",
    );
    expect(payoutOutput?.address).toBe(sellerAddress);
    expect(payoutOutput?.value.lovelace).toBe(PROCEED_FEE);
  });

  it("evaluates Compensated termination from active non-terminal state", async () => {
    const { sellerAddress, buyerAddress, sellerPkh, buyerPkh } =
      await getTestAddresses();

    const startRes = await contract.buildStartTx({
      caseId: "case-comp-001",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
      payer: makeSellerPayer(sellerAddress, "51"),
    });
    const startUtxo = startRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    const taskRes = await contract.buildTaskTx({
      utxo: startUtxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_1,
        incoming: [NODE_START],
        outgoing: [NODE_TASK_2],
      },
      artifactCid: CID_STEP_1,
      payer: makeSellerPayer(sellerAddress, "52"),
    });
    const activeUtxo = taskRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    // Omit sellerAddress to also verify enterprise fallback derived from datum.seller
    const compRes = await contract.buildCompensateTx({
      utxo: activeUtxo,
      payer: makeSellerPayer(sellerAddress, "53"),
    });

    expect(compRes.requiredSigners).toEqual([sellerPkh, buyerPkh]);
    expect(compRes.metrics.exUnits.map((e) => e.purpose).sort()).toEqual([
      "mint",
      "spend",
    ]);
    const payoutOutput = compRes.builtTx.outputs.find(
      (o) => o.label === "seller_payout",
    );
    expect(payoutOutput?.address).toBe(
      enterpriseAddressFromPubKeyHash(sellerPkh, "preprod"),
    );
    expect(payoutOutput?.value.lovelace).toBe(PROCEED_FEE);
  });

  it("evaluates unilateral InitRefund directly after Start (Seller signature only)", async () => {
    const { sellerAddress, buyerAddress, sellerPkh } = await getTestAddresses();

    const startRes = await contract.buildStartTx({
      caseId: "case-refund-001",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
      payer: makeSellerPayer(sellerAddress, "61"),
    });
    const startUtxo = startRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    const refundRes = await contract.buildInitRefundTx({
      utxo: startUtxo,
      sellerAddress,
      payer: makeSellerPayer(sellerAddress, "62"),
    });

    expect(refundRes.requiredSigners).toEqual([sellerPkh]);
    expect(refundRes.metrics.exUnits.map((e) => e.purpose).sort()).toEqual([
      "mint",
      "spend",
    ]);
    const refundOutput = refundRes.builtTx.outputs.find(
      (o) => o.label === "seller_refund",
    );
    expect(refundOutput?.address).toBe(sellerAddress);
    expect(refundOutput?.value.lovelace).toBe(PROCEED_FEE);
  });

  it("enforces pre-flight state & address guards before script evaluation", async () => {
    const { sellerAddress, buyerAddress } = await getTestAddresses();

    const startRes = await contract.buildStartTx({
      caseId: "case-guards-001",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
      payer: makeSellerPayer(sellerAddress, "71"),
    });
    const startUtxo = startRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    // Cannot Compensate or Uncompensate in initial state
    await expect(
      contract.buildCompensateTx({
        utxo: startUtxo,
        sellerAddress,
        payer: makeSellerPayer(sellerAddress, "72"),
      }),
    ).rejects.toThrow(/active workflow state/i);

    await expect(
      contract.buildUncompensateTx({
        utxo: startUtxo,
        sellerAddress,
        payer: makeSellerPayer(sellerAddress, "72"),
      }),
    ).rejects.toThrow(/active workflow state/i);

    // Cannot Task with invalid next node or invalid CID length
    await expect(
      contract.buildTaskTx({
        utxo: startUtxo,
        sellerAddress,
        workflow: { current: NODE_TASK_2, incoming: [NODE_START] },
        artifactCid: CID_STEP_1,
        payer: makeSellerPayer(sellerAddress, "72"),
      }),
    ).rejects.toThrow(/Invalid BPMN task transition/i);

    await expect(
      contract.buildTaskTx({
        utxo: startUtxo,
        sellerAddress,
        workflow: {
          current: NODE_TASK_1,
          incoming: [NODE_START],
          outgoing: [NODE_TASK_2],
        },
        artifactCid: "too-short-cid",
        payer: makeSellerPayer(sellerAddress, "72"),
      }),
    ).rejects.toThrow(/\[32\.\.64\]/);

    // Advance to active non-terminal state
    const taskRes = await contract.buildTaskTx({
      utxo: startUtxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_1,
        incoming: [NODE_START],
        outgoing: [NODE_TASK_2],
      },
      artifactCid: CID_STEP_1,
      payer: makeSellerPayer(sellerAddress, "73"),
    });
    const activeUtxo = taskRes.builtTx.outputs.find(
      (o) => o.label === "enact_state",
    )!;

    // Cannot InitRefund after Task has run
    await expect(
      contract.buildInitRefundTx({
        utxo: activeUtxo,
        sellerAddress,
        payer: makeSellerPayer(sellerAddress, "74"),
      }),
    ).rejects.toThrow(/initial pre-task state/i);

    // Cannot Uncompensate while outgoing is still present
    await expect(
      contract.buildUncompensateTx({
        utxo: activeUtxo,
        sellerAddress,
        payer: makeSellerPayer(sellerAddress, "74"),
      }),
    ).rejects.toThrow(/terminal workflow node/i);

    // Cannot pass buyerAddress as sellerAddress
    await expect(
      contract.buildCompensateTx({
        utxo: activeUtxo,
        sellerAddress: buyerAddress,
        payer: makeSellerPayer(sellerAddress, "74"),
      }),
    ).rejects.toThrow(/does not match datum\.seller/i);
  });

  it("supports both non-custodial partial witness merging and direct BuiltTx co-signing", async () => {
    const { sellerAddress, buyerAddress, sellerPkh, buyerPkh } =
      await getTestAddresses();

    const startRes = await contract.buildStartTx({
      caseId: "case-sign-001",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
      payer: makeSellerPayer(sellerAddress, "81"),
    });

    // Mode A: Non-custodial partial signing + witness merge
    const sellerPartial = await partialSignTx(
      startRes.unsignedTxHex,
      sellerWallet,
    );
    const buyerPartial = await partialSignTx(
      startRes.unsignedTxHex,
      buyerWallet,
    );
    const merged = await mergeSignedTxWitnesses(
      startRes.unsignedTxHex,
      [sellerPartial, buyerPartial],
      "preprod",
    );

    expect(merged.txHash).toBe(startRes.txHash);
    expect(merged.signedTxHex.length).toBeGreaterThan(
      startRes.unsignedTxHex.length,
    );
    expect(merged.signedKeyHashes).toContain(sellerPkh);
    expect(merged.signedKeyHashes).toContain(buyerPkh);

    // Mode B: Direct in-process BuiltTx co-signing
    const signedBuilt = await signBuiltTx(
      startRes.builtTx,
      [sellerWallet, buyerWallet],
      false,
    );
    expect(signedBuilt.missing).toHaveLength(0);
    expect(signedBuilt.signedTx).toBeDefined();
  });
});
