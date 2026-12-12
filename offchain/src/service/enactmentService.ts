import type { ISubmitter, Provider, Utxo } from "@meshsdk/core";
import { PROCEED_FEE } from "../contract/blueprint.js";
import type { EnactBpmnContract } from "../contract/builder.js";
import { decodeBpmnEnactDatum } from "../contract/codec.js";
import { decodeIpfsCidToUtf8 } from "../contract/helpers/primitives.js";
import { extractSttFromUtxo } from "../contract/helpers/stt.js";
import { mergeSignedTxWitnesses, submitSignedTx } from "../contract/signing.js";
import type {
  BpmnEnactDatum,
  BuildTxMetrics,
  BuildTxResult,
  NodeState,
  ScriptUtxoLocator,
  StartTxParams,
  SupportedNetwork,
  TaskTxParams,
  TerminateTxParams,
} from "../contract/types.js";
import { type IArtifactResolver, PassthroughCidResolver } from "../ports/artifactResolver.js";
import { type CaseRecord, type ICaseStore, InMemoryCaseStore } from "../ports/caseStore.js";

export class ServiceError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
  }
}

export class NotFoundError extends ServiceError {
  constructor(message: string) {
    super(message, 404);
  }
}

export class ProviderNotConfiguredError extends ServiceError {
  constructor(message = "Cardano provider/submitter is not configured (set BLOCKFROST_API_KEY)") {
    super(message, 503);
  }
}

export interface EnactmentServiceOptions {
  contract: EnactBpmnContract;
  caseStore?: ICaseStore;
  artifactResolver?: IArtifactResolver;
  provider?: Provider;
  submitter?: ISubmitter;
}

export interface HealthInfo {
  status: "ok";
  network: SupportedNetwork;
  policyId: string;
  scriptAddress: string;
  proceedFee: string;
  providerConfigured: boolean;
}

export interface SerializedBuildTxResponse {
  caseId?: string;
  unsignedTxHex: string;
  txHash: string;
  sttUnit: string;
  requiredSigners: string[];
  metrics: BuildTxMetrics;
}

export interface SubmitTxInput {
  signedTxHex?: string;
  unsignedTxHex?: string;
  partialSignedTxs?: string[];
  caseId?: string;
  sttUnit?: string;
}

export interface SubmitTxOutput {
  txHash: string;
  signedKeyHashes?: string[];
}

export interface ServiceTaskInput extends TaskTxParams {
  caseId?: string;
}

export interface ServiceTerminateInput extends TerminateTxParams {
  caseId?: string;
}

export interface SerializedBpmnEnactDatum {
  buyer: string;
  seller: string;
  thirdParty: string[];
  workflow: NodeState;
  artifactCid?: string;
  artifactCidUtf8?: string;
  hashBpmn: string;
  proceed: string;
}

export interface OnChainCaseState {
  utxoRef: string;
  lovelace: string;
  sttUnit: string;
  datum: SerializedBpmnEnactDatum;
}

export interface CaseInspectionResult {
  caseRecord: CaseRecord | null;
  onChain: OnChainCaseState | null;
}

export function serializeBuildTxResult(
  result: BuildTxResult,
  caseId?: string,
): SerializedBuildTxResponse {
  return {
    ...(caseId ? { caseId } : {}),
    unsignedTxHex: result.unsignedTxHex,
    txHash: result.txHash,
    sttUnit: result.sttUnit,
    requiredSigners: result.requiredSigners,
    metrics: result.metrics,
  };
}

function serializeDatum(datum: BpmnEnactDatum): SerializedBpmnEnactDatum {
  return {
    buyer: datum.buyer,
    seller: datum.seller,
    thirdParty: datum.thirdParty,
    workflow: datum.workflow,
    ...(datum.artifactCid
      ? {
          artifactCid: datum.artifactCid,
          artifactCidUtf8: decodeIpfsCidToUtf8(datum.artifactCid),
        }
      : {}),
    hashBpmn: datum.hashBpmn,
    proceed: datum.proceed.toString(),
  };
}

function asSubmitter(provider?: Provider): ISubmitter | undefined {
  if (provider && typeof provider.submitTx === "function") {
    return provider as ISubmitter;
  }
  return undefined;
}

/**
 * Application service orchestrating `EnactBpmnContract` (Layer 1 SDK),
 * `ICaseStore`, and `IArtifactResolver` for both REST API routes and programmatic consumers.
 */
export class EnactmentService {
  public readonly contract: EnactBpmnContract;
  public readonly caseStore: ICaseStore;
  public readonly artifactResolver: IArtifactResolver;
  private readonly provider?: Provider;
  private readonly submitter?: ISubmitter;

  constructor(options: EnactmentServiceOptions) {
    this.contract = options.contract;
    this.caseStore = options.caseStore ?? new InMemoryCaseStore();
    this.artifactResolver = options.artifactResolver ?? new PassthroughCidResolver();
    this.provider = options.provider;
    this.submitter = options.submitter ?? asSubmitter(options.provider);
  }

  getHealth(): HealthInfo {
    return {
      status: "ok",
      network: this.contract.blueprint.network,
      policyId: this.contract.blueprint.policyId,
      scriptAddress: this.contract.blueprint.scriptAddress,
      proceedFee: PROCEED_FEE.toString(),
      providerConfigured: Boolean(this.provider),
    };
  }

  async buildStart(params: StartTxParams): Promise<{ result: BuildTxResult; caseId: string }> {
    const result = await this.contract.buildStartTx(params);
    const caseId = params.caseId?.trim() || `case-${result.sttUnit.slice(-16)}`;
    const now = new Date().toISOString();

    await this.caseStore.save({
      caseId,
      sttUnit: result.sttUnit,
      buyerAddress: params.buyerAddress,
      sellerAddress: params.sellerAddress,
      thirdPartyAddresses: params.thirdPartyAddresses ?? [],
      hashBpmn: params.hashBpmn,
      latestTxHash: result.txHash,
      currentWorkflow: {
        current: params.workflow.current,
        outgoing: params.workflow.outgoing,
      },
      status: "initialized",
      createdAt: now,
      updatedAt: now,
    });

    return { result, caseId };
  }

  async buildTask(input: ServiceTaskInput): Promise<BuildTxResult> {
    const resolvedArtifact = await this.artifactResolver.resolveCid(input.artifactCid);
    const { locator, sellerAddress, trackedCase } = await this.resolveLocatorAndSeller(input);

    const result = await this.contract.buildTaskTx({
      ...locator,
      workflow: input.workflow,
      artifactCid: resolvedArtifact.cidHex,
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(input.payer ? { payer: input.payer } : {}),
    });

    const patch = {
      latestTxHash: result.txHash,
      currentWorkflow: input.workflow,
      latestArtifactCid: resolvedArtifact.cidUtf8,
      status: "active" as const,
    };
    if (trackedCase) {
      await this.caseStore.updateByCaseId(trackedCase.caseId, patch);
    } else {
      await this.caseStore.updateBySttUnit(result.sttUnit, patch);
    }

    return result;
  }

  async buildCompensate(input: ServiceTerminateInput): Promise<BuildTxResult> {
    const { locator, sellerAddress, trackedCase } = await this.resolveLocatorAndSeller(input);
    const result = await this.contract.buildCompensateTx({
      ...locator,
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(input.payer ? { payer: input.payer } : {}),
    });

    const patch = {
      latestTxHash: result.txHash,
      status: "compensated" as const,
    };
    if (trackedCase) {
      await this.caseStore.updateByCaseId(trackedCase.caseId, patch);
    } else {
      await this.caseStore.updateBySttUnit(result.sttUnit, patch);
    }

    return result;
  }

  async buildUncompensate(input: ServiceTerminateInput): Promise<BuildTxResult> {
    const { locator, sellerAddress, trackedCase } = await this.resolveLocatorAndSeller(input);
    const result = await this.contract.buildUncompensateTx({
      ...locator,
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(input.payer ? { payer: input.payer } : {}),
    });

    const patch = {
      latestTxHash: result.txHash,
      status: "uncompensated" as const,
    };
    if (trackedCase) {
      await this.caseStore.updateByCaseId(trackedCase.caseId, patch);
    } else {
      await this.caseStore.updateBySttUnit(result.sttUnit, patch);
    }

    return result;
  }

  async buildInitRefund(input: ServiceTerminateInput): Promise<BuildTxResult> {
    const { locator, sellerAddress, trackedCase } = await this.resolveLocatorAndSeller(input);
    const result = await this.contract.buildInitRefundTx({
      ...locator,
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(input.payer ? { payer: input.payer } : {}),
    });

    const patch = {
      latestTxHash: result.txHash,
      status: "refunded" as const,
    };
    if (trackedCase) {
      await this.caseStore.updateByCaseId(trackedCase.caseId, patch);
    } else {
      await this.caseStore.updateBySttUnit(result.sttUnit, patch);
    }

    return result;
  }

  async submitTransaction(input: SubmitTxInput): Promise<SubmitTxOutput> {
    if (!this.submitter) {
      throw new ProviderNotConfiguredError();
    }

    let finalSignedTxHex: string;
    let signedKeyHashes: string[] | undefined;

    if (input.signedTxHex && input.signedTxHex.trim().length > 0) {
      finalSignedTxHex = input.signedTxHex.trim();
    } else if (
      input.unsignedTxHex &&
      Array.isArray(input.partialSignedTxs) &&
      input.partialSignedTxs.length > 0
    ) {
      const merged = await mergeSignedTxWitnesses(
        input.unsignedTxHex.trim(),
        input.partialSignedTxs,
        this.contract.blueprint.network,
      );
      finalSignedTxHex = merged.signedTxHex;
      signedKeyHashes = merged.signedKeyHashes;
    } else {
      throw new ServiceError(
        "Provide either `signedTxHex` or `{ unsignedTxHex, partialSignedTxs: string[] }`",
        400,
      );
    }

    const txHash = await submitSignedTx(finalSignedTxHex, this.submitter);

    if (input.caseId) {
      await this.caseStore.updateByCaseId(input.caseId, { latestTxHash: txHash });
    } else if (input.sttUnit) {
      await this.caseStore.updateBySttUnit(input.sttUnit, { latestTxHash: txHash });
    }

    return {
      txHash,
      ...(signedKeyHashes ? { signedKeyHashes } : {}),
    };
  }

  async listCases(): Promise<CaseRecord[]> {
    return this.caseStore.list();
  }

  async getCase(idOrStt: string): Promise<CaseInspectionResult> {
    const trimmed = idOrStt.trim();
    if (!trimmed) {
      throw new ServiceError("Case identifier must be non-empty", 400);
    }

    const isUtxoRef = trimmed.includes("#");
    let caseRecord: CaseRecord | undefined;

    if (!isUtxoRef) {
      caseRecord =
        (await this.caseStore.getByCaseId(trimmed)) ?? (await this.caseStore.getBySttUnit(trimmed));
    }

    let onChain: OnChainCaseState | null = null;

    if (this.provider) {
      const locator: ScriptUtxoLocator = isUtxoRef
        ? { utxoRef: trimmed }
        : { sttUnit: caseRecord?.sttUnit ?? trimmed };

      try {
        const utxo = await this.contract.resolveScriptUtxo(locator);
        onChain = this.inspectScriptUtxo(utxo);
        if (!caseRecord) {
          caseRecord = await this.caseStore.getBySttUnit(onChain.sttUnit);
        }
      } catch (error) {
        // If we have a tracked case record (e.g. terminated/burned case), return it with onChain: null
        if (!caseRecord) {
          const message = error instanceof Error ? error.message : `Case "${trimmed}" not found`;
          throw new NotFoundError(message);
        }
      }
    }

    if (!caseRecord && !onChain) {
      throw new NotFoundError(`Case or UTxO "${trimmed}" not found`);
    }

    return {
      caseRecord: caseRecord ?? null,
      onChain,
    };
  }

  private inspectScriptUtxo(utxo: Utxo): OnChainCaseState {
    if (utxo.datum?.type !== "inline") {
      throw new ServiceError(
        `Script UTxO ${utxo.txHash}#${utxo.outputIndex} does not carry an inline BpmnEnactDatum`,
        422,
      );
    }
    const stt = extractSttFromUtxo(utxo, this.contract.blueprint.policyId);
    const decoded = decodeBpmnEnactDatum(utxo.datum.data.content);
    return {
      utxoRef: `${utxo.txHash}#${utxo.outputIndex}`,
      lovelace: (utxo.value.lovelace ?? 0n).toString(),
      sttUnit: stt.unit,
      datum: serializeDatum(decoded),
    };
  }

  private async resolveLocatorAndSeller(
    input: ScriptUtxoLocator & { caseId?: string; sellerAddress?: string },
  ): Promise<{
    locator: ScriptUtxoLocator;
    sellerAddress?: string;
    trackedCase?: CaseRecord;
  }> {
    let trackedCase: CaseRecord | undefined;
    if (input.caseId) {
      trackedCase = await this.caseStore.getByCaseId(input.caseId);
    }
    if (!trackedCase && input.sttUnit) {
      trackedCase = await this.caseStore.getBySttUnit(input.sttUnit);
    }

    const locator: ScriptUtxoLocator = {
      ...(input.utxo !== undefined ? { utxo: input.utxo } : {}),
      ...(input.utxoRef !== undefined ? { utxoRef: input.utxoRef } : {}),
      ...(input.sttUnit !== undefined
        ? { sttUnit: input.sttUnit }
        : trackedCase
          ? { sttUnit: trackedCase.sttUnit }
          : {}),
    };

    const sellerAddress = input.sellerAddress ?? trackedCase?.sellerAddress;

    return {
      locator,
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(trackedCase ? { trackedCase } : {}),
    };
  }
}
