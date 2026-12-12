import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  type ISubmitter,
  MeshWallet,
  type Provider,
  type UTxO,
  type Utxo,
} from "@meshsdk/core";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  createApp,
  EnactBpmnContract,
  EnactmentService,
  InMemoryCaseStore,
  PROCEED_FEE,
  partialSignTx,
} from "../src/index.js";

const SELLER_MNEMONIC = MeshWallet.brew() as string[];
const BUYER_MNEMONIC = MeshWallet.brew() as string[];

const HASH_BPMN = Buffer.from("bpmn-api", "utf8").toString("hex");
const NODE_START = Buffer.from("Start", "utf8").toString("hex");
const NODE_TASK_1 = Buffer.from("Task1", "utf8").toString("hex");
const NODE_TASK_2 = Buffer.from("Task2", "utf8").toString("hex");
const CID_STEP_1 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const CID_STEP_2 = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

function utxoV2ToV1(utxo: Utxo): UTxO {
  const amount = Object.entries(utxo.value).map(([unit, qty]) => ({
    unit,
    quantity: qty.toString(),
  }));

  const plutusData =
    utxo.datum && utxo.datum.type === "inline" && utxo.datum.data.type === "CBOR"
      ? utxo.datum.data.content
      : undefined;

  return {
    input: {
      txHash: utxo.txHash,
      outputIndex: utxo.outputIndex,
    },
    output: {
      address: utxo.address,
      amount,
      ...(plutusData ? { plutusData } : {}),
    },
  };
}

function createMockLedger(sellerAddress: string) {
  const ledgerUtxos: UTxO[] = [
    {
      input: { txHash: "aa".repeat(32), outputIndex: 0 },
      output: {
        address: sellerAddress,
        amount: [{ unit: "lovelace", quantity: "50000000" }],
      },
    },
    {
      input: { txHash: "aa".repeat(32), outputIndex: 1 },
      output: {
        address: sellerAddress,
        amount: [{ unit: "lovelace", quantity: "10000000" }],
      },
    },
  ];
  const submittedTxs: string[] = [];

  const provider = {
    async fetchAddressUTxOs(address: string, asset?: string): Promise<UTxO[]> {
      return ledgerUtxos.filter((u) => {
        if (u.output.address !== address) return false;
        if (!asset) return true;
        return u.output.amount.some((a) => a.unit === asset && BigInt(a.quantity) > 0n);
      });
    },
    async fetchUTxOs(hash: string, index?: number): Promise<UTxO[]> {
      return ledgerUtxos.filter(
        (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
      );
    },
    async fetchProtocolParameters() {
      return DEFAULT_PROTOCOL_PARAMETERS;
    },
    async submitTx(txHex: string): Promise<string> {
      submittedTxs.push(txHex);
      return "ff".repeat(32);
    },
  } as unknown as Provider & ISubmitter;

  return {
    provider,
    submittedTxs,
    replaceScriptUtxo(oldUnit: string, nextScriptUtxo: Utxo | null) {
      for (let i = ledgerUtxos.length - 1; i >= 0; i--) {
        if (ledgerUtxos[i]!.output.amount.some((a) => a.unit === oldUnit)) {
          ledgerUtxos.splice(i, 1);
        }
      }
      if (nextScriptUtxo) {
        ledgerUtxos.push(utxoV2ToV1(nextScriptUtxo));
      }
    },
  };
}

describe("Express REST API smoke tests", () => {
  const sellerWallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: SELLER_MNEMONIC },
  });
  const buyerWallet = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: BUYER_MNEMONIC },
  });

  async function createTestHarness() {
    const sellerAddress = await sellerWallet.getChangeAddress();
    const buyerAddress = await buyerWallet.getChangeAddress();
    const ledger = createMockLedger(sellerAddress);
    const contract = new EnactBpmnContract({
      network: "preprod",
      provider: ledger.provider,
      submitter: ledger.provider,
      params: DEFAULT_PROTOCOL_PARAMETERS,
      costModels: [
        DEFAULT_V1_COST_MODEL_LIST,
        DEFAULT_V2_COST_MODEL_LIST,
        DEFAULT_V3_COST_MODEL_LIST,
      ],
    });
    const caseStore = new InMemoryCaseStore();
    const service = new EnactmentService({
      contract,
      caseStore,
      provider: ledger.provider,
      submitter: ledger.provider,
    });
    const app = createApp(service);
    return { app, service, contract, ledger, sellerAddress, buyerAddress };
  }

  it("GET /api/health returns network, policyId, scriptAddress, and proceedFee", async () => {
    const { app, contract } = await createTestHarness();
    const res = await request(app).get("/api/health").expect(200);

    expect(res.body).toEqual({
      status: "ok",
      network: "preprod",
      policyId: contract.blueprint.policyId,
      scriptAddress: contract.blueprint.scriptAddress,
      proceedFee: PROCEED_FEE.toString(),
      providerConfigured: true,
    });
  });

  it("executes Start -> GET /api/cases -> Task -> Uncompensated -> Submit (merged witnesses)", async () => {
    const { app, contract, ledger, sellerAddress, buyerAddress } = await createTestHarness();

    // 1. POST /api/tx/start
    const startRes = await request(app)
      .post("/api/tx/start")
      .send({
        caseId: "api-case-001",
        buyerAddress,
        sellerAddress,
        workflow: {
          current: NODE_START,
          outgoing: [NODE_TASK_1],
        },
        hashBpmn: HASH_BPMN,
      })
      .expect(200);

    expect(startRes.body.caseId).toBe("api-case-001");
    expect(startRes.body.unsignedTxHex).toMatch(/^[0-9a-f]+$/i);
    expect(startRes.body.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(startRes.body.sttUnit.startsWith(contract.blueprint.policyId)).toBe(true);
    expect(startRes.body.requiredSigners).toHaveLength(2);
    expect(Number(startRes.body.metrics.feeLovelace)).toBeGreaterThan(0);

    // Simulate Start output landing on-chain in our mock ledger by building the matching state UTxO
    const directStart = await contract.buildStartTx({
      caseId: "api-case-001",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
    });
    const startUtxo = directStart.builtTx.outputs.find((o) => o.label === "enact_state")!;
    ledger.replaceScriptUtxo(startRes.body.sttUnit, startUtxo);

    // 2. GET /api/cases/api-case-001 (returns both tracked record and decoded on-chain datum)
    const caseRes = await request(app).get("/api/cases/api-case-001").expect(200);
    expect(caseRes.body.caseRecord.caseId).toBe("api-case-001");
    expect(caseRes.body.caseRecord.status).toBe("initialized");
    expect(caseRes.body.onChain.sttUnit).toBe(startRes.body.sttUnit);
    expect(caseRes.body.onChain.datum.workflow.current).toBe(NODE_START);
    expect(caseRes.body.onChain.datum.proceed).toBe(PROCEED_FEE.toString());

    // 3. POST /api/tx/task (Start -> Task 1 -> terminal Task 2)
    const task1Res = await request(app)
      .post("/api/tx/task")
      .send({
        caseId: "api-case-001",
        workflow: {
          current: NODE_TASK_1,
          incoming: [NODE_START],
          outgoing: [NODE_TASK_2],
        },
        artifactCid: CID_STEP_1,
      })
      .expect(200);

    expect(task1Res.body.sttUnit).toBe(startRes.body.sttUnit);
    expect(task1Res.body.metrics.exUnits[0].purpose).toBe("spend");

    // Advance mock ledger to Task 1 output, then Task 2 terminal output
    const directTask1 = await contract.buildTaskTx({
      utxo: startUtxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_1,
        incoming: [NODE_START],
        outgoing: [NODE_TASK_2],
      },
      artifactCid: CID_STEP_1,
    });
    const task1Utxo = directTask1.builtTx.outputs.find((o) => o.label === "enact_state")!;
    ledger.replaceScriptUtxo(startRes.body.sttUnit, task1Utxo);

    const directTask2 = await contract.buildTaskTx({
      utxo: task1Utxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_2,
        incoming: [NODE_TASK_1],
      },
      artifactCid: CID_STEP_2,
    });
    const task2Utxo = directTask2.builtTx.outputs.find((o) => o.label === "enact_state")!;
    ledger.replaceScriptUtxo(startRes.body.sttUnit, task2Utxo);

    // 4. POST /api/tx/uncompensate (omits sellerAddress; resolved from ICaseStore)
    const uncompRes = await request(app)
      .post("/api/tx/uncompensate")
      .send({
        caseId: "api-case-001",
      })
      .expect(200);

    expect(uncompRes.body.sttUnit).toBe(startRes.body.sttUnit);
    expect(uncompRes.body.metrics.exUnits).toHaveLength(2);

    // 5. Partial-sign with Seller & Buyer wallets and submit via POST /api/tx/submit
    const sellerPartial = await partialSignTx(uncompRes.body.unsignedTxHex, sellerWallet);
    const buyerPartial = await partialSignTx(uncompRes.body.unsignedTxHex, buyerWallet);

    const submitRes = await request(app)
      .post("/api/tx/submit")
      .send({
        unsignedTxHex: uncompRes.body.unsignedTxHex,
        partialSignedTxs: [sellerPartial, buyerPartial],
        caseId: "api-case-001",
      })
      .expect(200);

    expect(submitRes.body.txHash).toBe("ff".repeat(32));
    expect(submitRes.body.signedKeyHashes).toHaveLength(2);
    expect(ledger.submittedTxs).toHaveLength(1);
  });

  it("supports POST /api/tx/init-refund and POST /api/tx/compensate", async () => {
    const { app, contract, ledger, sellerAddress, buyerAddress } = await createTestHarness();

    // Start case A for init-refund
    const startA = await contract.buildStartTx({
      caseId: "api-case-refund",
      buyerAddress,
      sellerAddress,
      workflow: { current: NODE_START, outgoing: [NODE_TASK_1] },
      hashBpmn: HASH_BPMN,
    });
    const startAUtxo = startA.builtTx.outputs.find((o) => o.label === "enact_state")!;
    ledger.replaceScriptUtxo(startA.sttUnit, startAUtxo);

    const refundRes = await request(app)
      .post("/api/tx/init-refund")
      .send({ sttUnit: startA.sttUnit, sellerAddress })
      .expect(200);

    expect(refundRes.body.requiredSigners).toHaveLength(1);
    expect(refundRes.body.metrics.exUnits).toHaveLength(2);

    // Advance case A to Task 1 for compensate
    const taskA = await contract.buildTaskTx({
      utxo: startAUtxo,
      sellerAddress,
      workflow: {
        current: NODE_TASK_1,
        incoming: [NODE_START],
        outgoing: [NODE_TASK_2],
      },
      artifactCid: CID_STEP_1,
    });
    const taskAUtxo = taskA.builtTx.outputs.find((o) => o.label === "enact_state")!;
    ledger.replaceScriptUtxo(startA.sttUnit, taskAUtxo);

    const compRes = await request(app)
      .post("/api/tx/compensate")
      .send({ sttUnit: startA.sttUnit, sellerAddress })
      .expect(200);

    expect(compRes.body.requiredSigners).toHaveLength(2);
    expect(compRes.body.metrics.exUnits).toHaveLength(2);
  });

  it("returns 400 for invalid requests and 404 for unknown cases/routes", async () => {
    const { app } = await createTestHarness();

    await request(app).post("/api/tx/start").send({ buyerAddress: "" }).expect(400);

    await request(app).post("/api/tx/submit").send({}).expect(400);

    await request(app).get("/api/cases/nonexistent-case").expect(404);
    await request(app).get("/api/does-not-exist").expect(404);
  });
});
