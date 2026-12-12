import "dotenv/config";
import { MeshWallet } from "@meshsdk/core";
import {
  type CaseInspectionResult,
  getNetworkId,
  type HealthInfo,
  loadEnv,
  partialSignTx,
  type SerializedBuildTxResponse,
  type SubmitTxOutput,
} from "../src/index.js";

type Scenario = "happy" | "compensate" | "refund";

interface StepMetricRow {
  step: string;
  txHash: string;
  feeLovelace: string;
  txSizeBytes: number;
  exUnits: string;
  confirmMs: number;
}

const HASH_BPMN = Buffer.from("bpmn-v2", "utf8").toString("hex");
const NODE_START = Buffer.from("Start", "utf8").toString("hex");
const NODE_TASK_1 = Buffer.from("Task1", "utf8").toString("hex");
const NODE_TASK_2 = Buffer.from("Task2", "utf8").toString("hex");

const CID_STEP_1 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const CID_STEP_2 = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

function getArgValue(prefix: string): string | undefined {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

function parseScenario(raw: string | undefined): Scenario {
  const val = (raw ?? "happy").trim().toLowerCase();
  if (val === "happy" || val === "compensate" || val === "refund") {
    return val;
  }
  throw new Error(`Invalid --scenario="${raw}". Expected one of: happy, compensate, refund`);
}

function loadWalletFromEnv(envVar: string, networkId: 0 | 1): MeshWallet {
  const raw = process.env[envVar]?.trim();
  if (!raw) {
    throw new Error(
      `Missing ${envVar} in offchain/.env. Run "npm --prefix offchain run wallet:generate -- --write-env" first.`,
    );
  }
  const words = raw.split(/\s+/).filter(Boolean);
  return new MeshWallet({
    networkId,
    key: { type: "mnemonic", words },
  });
}

async function apiJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${JSON.stringify(body)}`);
  }
  return body as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForOnChainState(
  baseUrl: string,
  caseId: string,
  expected: { txHash: string } | { spent: true },
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<number> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const inspection = await apiJson<CaseInspectionResult>(
      baseUrl,
      `/api/cases/${encodeURIComponent(caseId)}`,
    );

    if ("spent" in expected) {
      if (inspection.onChain === null) {
        return Date.now() - startedAt;
      }
    } else if (inspection.onChain?.utxoRef.startsWith(`${expected.txHash}#`)) {
      return Date.now() - startedAt;
    }

    await sleep(pollIntervalMs);
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for case "${caseId}" to reach expected on-chain state`,
  );
}

function formatExUnits(buildRes: SerializedBuildTxResponse): string {
  if (buildRes.metrics.exUnits.length === 0) {
    return "-";
  }
  return buildRes.metrics.exUnits
    .map((e) => `${e.purpose}(mem=${e.mem},steps=${e.steps})`)
    .join("; ");
}

async function executeStep(options: {
  baseUrl: string;
  stepName: string;
  endpoint: string;
  payload: Record<string, unknown>;
  sellerWallet: MeshWallet;
  buyerWallet: MeshWallet;
  terminal: boolean;
  timeoutMs: number;
  pollIntervalMs: number;
}): Promise<{
  caseId: string;
  sttUnit: string;
  txHash: string;
  metric: StepMetricRow;
}> {
  const {
    baseUrl,
    stepName,
    endpoint,
    payload,
    sellerWallet,
    buyerWallet,
    terminal,
    timeoutMs,
    pollIntervalMs,
  } = options;

  console.log(`\n[${stepName}] Building via POST ${endpoint}...`);
  const buildRes = await apiJson<SerializedBuildTxResponse>(baseUrl, endpoint, {
    method: "POST",
    body: JSON.stringify(payload),
  });

  const caseId = buildRes.caseId ?? (payload.caseId as string);
  console.log(
    `[${stepName}] Built txHash=${buildRes.txHash} (fee=${buildRes.metrics.feeLovelace} lovelace, size=${buildRes.metrics.txSizeBytes}B)`,
  );

  const sellerPartial = await partialSignTx(buildRes.unsignedTxHex, sellerWallet);
  const buyerPartial = await partialSignTx(buildRes.unsignedTxHex, buyerWallet);

  console.log(`[${stepName}] Submitting merged signatures via POST /api/tx/submit...`);
  const submitRes = await apiJson<SubmitTxOutput>(baseUrl, "/api/tx/submit", {
    method: "POST",
    body: JSON.stringify({
      unsignedTxHex: buildRes.unsignedTxHex,
      partialSignedTxs: [sellerPartial, buyerPartial],
      caseId,
      sttUnit: buildRes.sttUnit,
    }),
  });

  console.log(`[${stepName}] Submitted txHash=${submitRes.txHash}. Waiting for confirmation...`);
  const confirmMs = await waitForOnChainState(
    baseUrl,
    caseId,
    terminal ? { spent: true } : { txHash: submitRes.txHash },
    timeoutMs,
    pollIntervalMs,
  );

  console.log(`[${stepName}] Confirmed in ${(confirmMs / 1000).toFixed(1)}s`);

  return {
    caseId,
    sttUnit: buildRes.sttUnit,
    txHash: submitRes.txHash,
    metric: {
      step: stepName,
      txHash: submitRes.txHash,
      feeLovelace: buildRes.metrics.feeLovelace,
      txSizeBytes: buildRes.metrics.txSizeBytes,
      exUnits: formatExUnits(buildRes),
      confirmMs,
    },
  };
}

async function main() {
  const env = loadEnv();
  const networkId = getNetworkId(env.network);
  const baseUrl = (
    getArgValue("--api=") ??
    process.env.API_URL ??
    `http://localhost:${env.port}`
  ).replace(/\/+$/, "");
  const scenario = parseScenario(getArgValue("--scenario="));
  const timeoutMs = Number.parseInt(getArgValue("--timeout-ms=") ?? "180000", 10);
  const pollIntervalMs = Number.parseInt(getArgValue("--poll-ms=") ?? "5000", 10);

  const sellerWallet = loadWalletFromEnv("SELLER_MNEMONIC", networkId);
  const buyerWallet = loadWalletFromEnv("BUYER_MNEMONIC", networkId);
  const sellerAddress = await sellerWallet.getChangeAddress();
  const buyerAddress = await buyerWallet.getChangeAddress();

  console.log(`Checking API health at ${baseUrl}/api/health...`);
  const health = await apiJson<HealthInfo>(baseUrl, "/api/health");
  console.log(
    `API OK: network=${health.network}, policyId=${health.policyId}, providerConfigured=${health.providerConfigured}`,
  );
  if (!health.providerConfigured) {
    throw new Error(
      "API server has providerConfigured=false. Set BLOCKFROST_API_KEY in offchain/.env and restart the server.",
    );
  }

  const caseId = `e2e-${scenario}-${Date.now()}`;
  const metrics: StepMetricRow[] = [];

  console.log(`\nStarting scenario="${scenario}" with caseId="${caseId}"`);

  // Step 1: Start
  const startStep = await executeStep({
    baseUrl,
    stepName: "Start",
    endpoint: "/api/tx/start",
    payload: {
      caseId,
      buyerAddress,
      sellerAddress,
      hashBpmn: HASH_BPMN,
      workflow: {
        current: NODE_START,
        outgoing: [NODE_TASK_1],
      },
    },
    sellerWallet,
    buyerWallet,
    terminal: false,
    timeoutMs,
    pollIntervalMs,
  });
  metrics.push(startStep.metric);

  if (scenario === "refund") {
    const refundStep = await executeStep({
      baseUrl,
      stepName: "InitRefund",
      endpoint: "/api/tx/init-refund",
      payload: {
        caseId,
        sellerAddress,
      },
      sellerWallet,
      buyerWallet,
      terminal: true,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(refundStep.metric);
  } else if (scenario === "compensate") {
    const task1Step = await executeStep({
      baseUrl,
      stepName: "Task1",
      endpoint: "/api/tx/task",
      payload: {
        caseId,
        sellerAddress,
        workflow: {
          incoming: [NODE_START],
          current: NODE_TASK_1,
          outgoing: [NODE_TASK_2],
        },
        artifactCid: CID_STEP_1,
      },
      sellerWallet,
      buyerWallet,
      terminal: false,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(task1Step.metric);

    const compStep = await executeStep({
      baseUrl,
      stepName: "Compensated",
      endpoint: "/api/tx/compensate",
      payload: {
        caseId,
        sellerAddress,
      },
      sellerWallet,
      buyerWallet,
      terminal: true,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(compStep.metric);
  } else {
    // happy path: Start -> Task1 -> Task2 (terminal) -> Uncompensated
    const task1Step = await executeStep({
      baseUrl,
      stepName: "Task1",
      endpoint: "/api/tx/task",
      payload: {
        caseId,
        sellerAddress,
        workflow: {
          incoming: [NODE_START],
          current: NODE_TASK_1,
          outgoing: [NODE_TASK_2],
        },
        artifactCid: CID_STEP_1,
      },
      sellerWallet,
      buyerWallet,
      terminal: false,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(task1Step.metric);

    const task2Step = await executeStep({
      baseUrl,
      stepName: "Task2 (terminal)",
      endpoint: "/api/tx/task",
      payload: {
        caseId,
        sellerAddress,
        workflow: {
          incoming: [NODE_TASK_1],
          current: NODE_TASK_2,
        },
        artifactCid: CID_STEP_2,
      },
      sellerWallet,
      buyerWallet,
      terminal: false,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(task2Step.metric);

    const uncompStep = await executeStep({
      baseUrl,
      stepName: "Uncompensated",
      endpoint: "/api/tx/uncompensate",
      payload: {
        caseId,
        sellerAddress,
      },
      sellerWallet,
      buyerWallet,
      terminal: true,
      timeoutMs,
      pollIntervalMs,
    });
    metrics.push(uncompStep.metric);
  }

  console.log(`\nScenario "${scenario}" completed for caseId="${caseId}":`);
  console.table(metrics);
}

main().catch((err: unknown) => {
  console.error("[run-api-e2e] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
