import type {
  BuiltTx,
  IEvaluator,
  ISubmitter,
  MConStr,
  MConStr0,
  MConStr1,
  Payer,
  PlutusScript,
  Protocol,
  Provider,
  UtxoInput,
} from "@meshsdk/core";

export type SupportedNetwork = "preprod" | "preview" | "mainnet";

/**
 * Current state of a task in the BPMN workflow (matches `constant/typev2.NodeState`).
 */
export interface NodeState {
  /** Hex-encoded hash of the current task (`DataHash`). */
  current: string;
  /** Hex-encoded hashes of possible previous tasks (`None` when undefined). */
  incoming?: string[];
  /** Hex-encoded hashes of possible next tasks (`None` when undefined). */
  outgoing?: string[];
}

/**
 * Unified datum for the `enact_bpmn` Plutus V3 validator (matches `constant/typev2.BpmnEnactDatum`).
 */
export interface BpmnEnactDatum {
  /** 28-byte hex payment key hash of the buyer. */
  buyer: string;
  /** 28-byte hex payment key hash of the seller (funder & fee/collateral payer). */
  seller: string;
  /** 28-byte hex payment key hashes of third-party participants. */
  thirdParty: string[];
  /** Current BPMN workflow node state. */
  workflow: NodeState;
  /** Optional hex-encoded IPFS CID bytes (32..64 bytes when present; `None` on `Start`). */
  artifactCid?: string;
  /** Hex-encoded hash of the BPMN choreography model (`DataHash`). */
  hashBpmn: string;
  /** Locked proceed amount in lovelace (`2_000_000n`). */
  proceed: bigint;
}

export type EnactAction =
  | "Start"
  | "Task"
  | "Compensated"
  | "Uncompensated"
  | "InitRefund"
  | "Enrich";

export const ENACT_ACTION_INDEX: Record<EnactAction, number> = {
  Start: 0,
  Task: 1,
  Compensated: 2,
  Uncompensated: 3,
  InitRefund: 4,
  Enrich: 5,
} as const;

export type MOption<T> = MConStr0<[T]> | MConStr1<[]>;

export type NodeStateData = MConStr0<
  [string, MOption<string[]>, MOption<string[]>]
>;

export type BpmnEnactDatumData = MConStr0<
  [string, string, string[], NodeStateData, MOption<string>, string, bigint]
>;

export type EnactActionData = MConStr<number, []>;

export interface SttAssetInfo {
  policyId: string;
  assetNameHex: string;
  /** Concatenated `policyId + assetNameHex` asset unit. */
  unit: string;
}

export interface EnactBpmnBlueprint {
  network: SupportedNetwork;
  networkId: 0 | 1;
  script: PlutusScript;
  scriptCbor: string;
  scriptHash: string;
  policyId: string;
  scriptAddress: string;
}

export interface TxExUnitsMetric {
  purpose: "spend" | "mint";
  mem: number;
  steps: number;
}

export interface BuildTxMetrics {
  feeLovelace: string;
  txSizeBytes: number;
  exUnits: TxExUnitsMetric[];
}

export interface BuildTxResult {
  unsignedTxHex: string;
  txHash: string;
  /** Concatenated `policyId + assetNameHex` State Thread Token unit. */
  sttUnit: string;
  /** Required signer key hashes (`[sellerPkh, buyerPkh]` or `[sellerPkh]`). */
  requiredSigners: string[];
  metrics: BuildTxMetrics;
  /** Mesh 2.0 `BuiltTx` retained in-process for direct `.sign()` / `.submit()`. */
  builtTx: BuiltTx;
}

export interface UtxoRef {
  txHash: string;
  outputIndex: number;
}

/**
 * Identifies the current script UTxO carrying the STT.
 * Provide at least one of `utxo`, `utxoRef`, or `sttUnit`.
 */
export interface ScriptUtxoLocator {
  /** Direct UTxO object (Mesh v2 `Utxo`, Mesh v1 `UTxO`, or UTxO CBOR hex). */
  utxo?: UtxoInput;
  /** Reference string `"<txHash>#<outputIndex>"` or `{ txHash, outputIndex }` (requires provider). */
  utxoRef?: string | UtxoRef;
  /** STT asset unit `policyId + assetNameHex` to look up at `scriptAddress` (requires provider). */
  sttUnit?: string;
}

export interface EnactBpmnContractOptions {
  network?: SupportedNetwork;
  provider?: Provider;
  submitter?: ISubmitter;
  evaluator?: IEvaluator | null;
  params?: Protocol;
  costModels?: number[][];
}

export interface StartTxParams {
  /** Buyer Bech32 address or 28-byte hex payment key hash. */
  buyerAddress: string;
  /** Seller Bech32 address (funder & default fee/collateral payer). */
  sellerAddress: string;
  /** Optional third-party Bech32 addresses or 28-byte hex payment key hashes. */
  thirdPartyAddresses?: string[];
  /** Initial workflow node state (`incoming` must be undefined, `outgoing` non-empty). */
  workflow: {
    current: string;
    outgoing: string[];
    incoming?: undefined;
  };
  /** Hex-encoded hash of the BPMN choreography model. */
  hashBpmn: string;
  /** Optional case identifier used to derive a deterministic <= 32-byte STT asset name. */
  caseId?: string;
  /** Optional seed UTxO reference used to derive an STT asset name when `caseId` is omitted. */
  seedUtxo?: UtxoRef;
  /** Optional explicit STT asset name (UTF-8 or hex, <= 32 bytes). */
  customAssetName?: string;
  /** Optional payer override (defaults to `sellerAddress`). Must spend at least one input from Seller. */
  payer?: Payer;
}

export interface TaskTxParams extends ScriptUtxoLocator {
  /** Next workflow node state (must satisfy `is_next_task_valid`). */
  workflow: NodeState;
  /** IPFS CID (UTF-8 e.g. `Qm...` / `bafy...`, or raw hex), 32..64 bytes. */
  artifactCid: string;
  /** Seller Bech32 address (used as default payer if `payer` is not provided). */
  sellerAddress?: string;
  /** Optional payer override (defaults to `sellerAddress` or enterprise address derived from `datum.seller`). */
  payer?: Payer;
}

export interface TerminateTxParams extends ScriptUtxoLocator {
  /**
   * Seller payout Bech32 address (staked `addr_test1q...` supported; payment key hash is verified
   * against `datum.seller`). Falls back to enterprise address derived from `datum.seller`.
   */
  sellerAddress?: string;
  /** Optional payer override (defaults to resolved `sellerPayoutAddress`). */
  payer?: Payer;
}
