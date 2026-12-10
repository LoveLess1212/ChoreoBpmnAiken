import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  TxBuilder,
  guard,
  mint,
  output,
  spend,
  toUtxo,
  type BuiltTx,
  type Payer,
  type Provider,
  type Utxo,
} from "@meshsdk/core";
import { PROCEED_FEE, getEnactBpmnBlueprint } from "./blueprint.js";
import {
  decodeBpmnEnactDatum,
  deriveSttAssetName,
  encodeBpmnEnactDatum,
  encodeEnactAction,
  encodeIpfsCid,
  ensureHexHash,
  enterpriseAddressFromPubKeyHash,
  extractSttFromUtxo,
  isNextTaskValid,
  resolvePubKeyHash,
} from "./codec.js";
import type {
  BpmnEnactDatum,
  BuildTxResult,
  EnactBpmnBlueprint,
  EnactBpmnContractOptions,
  ScriptUtxoLocator,
  StartTxParams,
  TaskTxParams,
  TerminateTxParams,
  TxExUnitsMetric,
  UtxoRef,
} from "./types.js";

function parseUtxoRef(ref: string | UtxoRef): UtxoRef {
  if (typeof ref !== "string") {
    return {
      txHash: ensureHexHash(ref.txHash, "utxoRef.txHash", 32),
      outputIndex: ref.outputIndex,
    };
  }
  const [txHashPart, indexPart] = ref.split("#");
  if (!txHashPart || indexPart === undefined) {
    throw new Error(
      `Invalid utxoRef "${ref}": expected "<txHash>#<outputIndex>" format`,
    );
  }
  const outputIndex = Number.parseInt(indexPart, 10);
  if (!Number.isInteger(outputIndex) || outputIndex < 0) {
    throw new Error(`Invalid outputIndex in utxoRef "${ref}"`);
  }
  return {
    txHash: ensureHexHash(txHashPart, "utxoRef.txHash", 32),
    outputIndex,
  };
}

function deduplicateSigners(signers: string[]): string[] {
  return [...new Set(signers)];
}

function extractMetrics(builtTx: BuiltTx): BuildTxResult["metrics"] {
  const exUnits: TxExUnitsMetric[] = [];
  for (const redeemer of builtTx.redeemers) {
    if (redeemer.tag === "SPEND" || redeemer.tag === "MINT") {
      exUnits.push({
        purpose: redeemer.tag === "SPEND" ? "spend" : "mint",
        mem: Number(redeemer.exUnits.mem),
        steps: Number(redeemer.exUnits.steps),
      });
    }
  }
  return {
    feeLovelace: builtTx.fee.toString(),
    txSizeBytes: builtTx.tx.length / 2,
    exUnits,
  };
}

/**
 * Pure TypeScript Core SDK for constructing `enact_bpmn` (`validatorv2.ak`) Plutus V3 transactions
 * using Mesh 2.0's declarative `TxBuilder` and local Scalus evaluation.
 */
export class EnactBpmnContract {
  public readonly blueprint: EnactBpmnBlueprint;
  public readonly txBuilder: TxBuilder;
  private readonly provider?: Provider;

  constructor(options: EnactBpmnContractOptions = {}) {
    const network = options.network ?? "preprod";
    this.blueprint = getEnactBpmnBlueprint(network);
    this.provider = options.provider;

    // When no provider is supplied (offline / unit test mode), supply default protocol parameters
    // and Plutus V1/V2/V3 cost models so Mesh 2.0's local Scalus evaluator runs with zero network I/O.
    const useOfflineDefaults = options.provider === undefined;
    const params =
      options.params ?? (useOfflineDefaults ? DEFAULT_PROTOCOL_PARAMETERS : undefined);
    const costModels =
      options.costModels ??
      (useOfflineDefaults
        ? [
            DEFAULT_V1_COST_MODEL_LIST,
            DEFAULT_V2_COST_MODEL_LIST,
            DEFAULT_V3_COST_MODEL_LIST,
          ]
        : undefined);

    this.txBuilder = new TxBuilder({
      network,
      ...(options.provider ? { provider: options.provider } : {}),
      ...(options.submitter ? { submitter: options.submitter } : {}),
      ...(options.evaluator !== undefined ? { evaluator: options.evaluator } : {}),
      ...(params ? { params } : {}),
      ...(costModels ? { costModels } : {}),
    });
  }

  /**
   * 1. `Start` (`EnactActions::Start` = index 0)
   * Mints +1 State Thread Token (STT), locks `PROCEED_FEE` + STT at `scriptAddress` with initial
   * inline `BpmnEnactDatum` (`incoming = None`, `artifactCid = None`), and requires both Buyer
   * and Seller signatures. Seller is the default fee/collateral payer (satisfying `any_input_from`).
   */
  async buildStartTx(params: StartTxParams): Promise<BuildTxResult> {
    if (params.workflow.incoming !== undefined) {
      throw new Error("Start workflow must not have incoming tasks (incoming must be None)");
    }
    if (!params.workflow.outgoing || params.workflow.outgoing.length === 0) {
      throw new Error("Start workflow must specify at least one outgoing task");
    }

    const buyerPkh = resolvePubKeyHash(params.buyerAddress, "buyerAddress");
    const sellerPkh = resolvePubKeyHash(params.sellerAddress, "sellerAddress");
    const thirdPartyPkhs = (params.thirdPartyAddresses ?? []).map((addr, idx) =>
      resolvePubKeyHash(addr, `thirdPartyAddresses[${idx}]`),
    );

    const assetNameHex = deriveSttAssetName({
      caseId: params.caseId,
      seedUtxo: params.seedUtxo,
      customAssetName: params.customAssetName,
    });
    const sttUnit = `${this.blueprint.policyId}${assetNameHex}`;

    const startDatum = encodeBpmnEnactDatum({
      buyer: buyerPkh,
      seller: sellerPkh,
      thirdParty: thirdPartyPkhs,
      workflow: {
        current: ensureHexHash(params.workflow.current, "workflow.current"),
        outgoing: params.workflow.outgoing.map((h, i) =>
          ensureHexHash(h, `workflow.outgoing[${i}]`),
        ),
      },
      hashBpmn: ensureHexHash(params.hashBpmn, "hashBpmn"),
      proceed: PROCEED_FEE,
    });

    const payer: Payer = params.payer ?? params.sellerAddress;
    const builtTx = await this.txBuilder.build(
      [
        mint.plutus({
          script: this.blueprint.script,
          redeemer: { data: encodeEnactAction("Start") },
          assets: { [assetNameHex]: 1n },
        }),
        output({
          address: this.blueprint.scriptAddress,
          value: {
            lovelace: PROCEED_FEE,
            [sttUnit]: 1n,
          },
          datum: {
            type: "inline",
            data: startDatum,
          },
          label: "enact_state",
        }),
        guard.pubKey({ keyHash: buyerPkh }),
        guard.pubKey({ keyHash: sellerPkh }),
      ],
      { payer },
    );

    return {
      unsignedTxHex: builtTx.tx,
      txHash: builtTx.txHash,
      sttUnit,
      requiredSigners: deduplicateSigners([sellerPkh, buyerPkh]),
      metrics: extractMetrics(builtTx),
      builtTx,
    };
  }

  /**
   * 2. `Task` (`EnactActions::Task` = index 1)
   * Spends the current STT UTxO, validates `is_next_task_valid` and IPFS CID `[32..64]` bytes,
   * preserves immutable datum fields, and recreates the continuing STT output at `scriptAddress`.
   */
  async buildTaskTx(params: TaskTxParams): Promise<BuildTxResult> {
    const currentUtxo = await this.resolveScriptUtxo(params);
    const stt = extractSttFromUtxo(currentUtxo, this.blueprint.policyId);
    const oldDatum = this.decodeUtxoDatum(currentUtxo);

    if (!isNextTaskValid(oldDatum.workflow, params.workflow)) {
      throw new Error(
        `Invalid BPMN task transition from "${oldDatum.workflow.current}" to "${params.workflow.current}"`,
      );
    }

    const encodedCidHex = encodeIpfsCid(params.artifactCid);
    const nextDatum = encodeBpmnEnactDatum({
      buyer: oldDatum.buyer,
      seller: oldDatum.seller,
      thirdParty: oldDatum.thirdParty,
      workflow: params.workflow,
      artifactCid: encodedCidHex,
      hashBpmn: oldDatum.hashBpmn,
      proceed: oldDatum.proceed,
    });

    const sellerDefaultAddress = this.resolveSellerAddress(
      oldDatum.seller,
      params.sellerAddress,
    );
    const payer: Payer = params.payer ?? sellerDefaultAddress;

    const builtTx = await this.txBuilder.build(
      [
        spend.plutus({
          utxo: currentUtxo,
          script: this.blueprint.script,
          redeemer: { data: encodeEnactAction("Task") },
        }),
        output({
          address: this.blueprint.scriptAddress,
          value: {
            lovelace: PROCEED_FEE,
            [stt.unit]: 1n,
          },
          datum: {
            type: "inline",
            data: nextDatum,
          },
          label: "enact_state",
        }),
        guard.pubKey({ keyHash: oldDatum.buyer }),
        guard.pubKey({ keyHash: oldDatum.seller }),
      ],
      { payer },
    );

    return {
      unsignedTxHex: builtTx.tx,
      txHash: builtTx.txHash,
      sttUnit: stt.unit,
      requiredSigners: deduplicateSigners([oldDatum.seller, oldDatum.buyer]),
      metrics: extractMetrics(builtTx),
      builtTx,
    };
  }

  /**
   * 3. `Compensated` (`EnactActions::Compensated` = index 2)
   * Spends the active STT UTxO (`incoming != None`), burns `-1n` STT, refunds `PROCEED_FEE` to
   * `sellerPayoutAddress`, and requires both Buyer and Seller signatures.
   */
  async buildCompensateTx(params: TerminateTxParams): Promise<BuildTxResult> {
    const currentUtxo = await this.resolveScriptUtxo(params);
    const stt = extractSttFromUtxo(currentUtxo, this.blueprint.policyId);
    const oldDatum = this.decodeUtxoDatum(currentUtxo);

    if (oldDatum.workflow.incoming === undefined) {
      throw new Error(
        "Compensated action requires an active workflow state (workflow.incoming != None)",
      );
    }

    const sellerPayoutAddress = this.resolveSellerAddress(
      oldDatum.seller,
      params.sellerAddress,
    );
    const payer: Payer = params.payer ?? sellerPayoutAddress;
    const redeemerData = encodeEnactAction("Compensated");

    const builtTx = await this.txBuilder.build(
      [
        spend.plutus({
          utxo: currentUtxo,
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
        }),
        mint.plutus({
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
          assets: { [stt.assetNameHex]: -1n },
        }),
        output({
          address: sellerPayoutAddress,
          value: { lovelace: PROCEED_FEE },
          label: "seller_payout",
        }),
        guard.pubKey({ keyHash: oldDatum.buyer }),
        guard.pubKey({ keyHash: oldDatum.seller }),
      ],
      { payer },
    );

    return {
      unsignedTxHex: builtTx.tx,
      txHash: builtTx.txHash,
      sttUnit: stt.unit,
      requiredSigners: deduplicateSigners([oldDatum.seller, oldDatum.buyer]),
      metrics: extractMetrics(builtTx),
      builtTx,
    };
  }

  /**
   * 4. `Uncompensated` (`EnactActions::Uncompensated` = index 3)
   * Normal workflow termination at a terminal node (`incoming != None`, `outgoing == None`).
   * Spends the STT UTxO, burns `-1n` STT, pays `PROCEED_FEE` to `sellerPayoutAddress`, and
   * requires both Buyer and Seller signatures.
   */
  async buildUncompensateTx(params: TerminateTxParams): Promise<BuildTxResult> {
    const currentUtxo = await this.resolveScriptUtxo(params);
    const stt = extractSttFromUtxo(currentUtxo, this.blueprint.policyId);
    const oldDatum = this.decodeUtxoDatum(currentUtxo);

    if (oldDatum.workflow.incoming === undefined) {
      throw new Error(
        "Uncompensated action requires an active workflow state (workflow.incoming != None)",
      );
    }
    if (oldDatum.workflow.outgoing !== undefined) {
      throw new Error(
        "Uncompensated action requires a terminal workflow node (workflow.outgoing == None)",
      );
    }

    const sellerPayoutAddress = this.resolveSellerAddress(
      oldDatum.seller,
      params.sellerAddress,
    );
    const payer: Payer = params.payer ?? sellerPayoutAddress;
    const redeemerData = encodeEnactAction("Uncompensated");

    const builtTx = await this.txBuilder.build(
      [
        spend.plutus({
          utxo: currentUtxo,
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
        }),
        mint.plutus({
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
          assets: { [stt.assetNameHex]: -1n },
        }),
        output({
          address: sellerPayoutAddress,
          value: { lovelace: PROCEED_FEE },
          label: "seller_payout",
        }),
        guard.pubKey({ keyHash: oldDatum.buyer }),
        guard.pubKey({ keyHash: oldDatum.seller }),
      ],
      { payer },
    );

    return {
      unsignedTxHex: builtTx.tx,
      txHash: builtTx.txHash,
      sttUnit: stt.unit,
      requiredSigners: deduplicateSigners([oldDatum.seller, oldDatum.buyer]),
      metrics: extractMetrics(builtTx),
      builtTx,
    };
  }

  /**
   * 5. `InitRefund` (`EnactActions::InitRefund` = index 4)
   * Unilateral Seller refund in the initial pre-task state (`incoming == None`).
   * Spends the STT UTxO, burns `-1n` STT, refunds input lovelace to `sellerPayoutAddress`,
   * and requires ONLY the Seller's signature.
   */
  async buildInitRefundTx(params: TerminateTxParams): Promise<BuildTxResult> {
    const currentUtxo = await this.resolveScriptUtxo(params);
    const stt = extractSttFromUtxo(currentUtxo, this.blueprint.policyId);
    const oldDatum = this.decodeUtxoDatum(currentUtxo);

    if (oldDatum.workflow.incoming !== undefined) {
      throw new Error(
        "InitRefund action is only valid in the initial pre-task state (workflow.incoming == None)",
      );
    }

    const sellerPayoutAddress = this.resolveSellerAddress(
      oldDatum.seller,
      params.sellerAddress,
    );
    const payer: Payer = params.payer ?? sellerPayoutAddress;
    const redeemerData = encodeEnactAction("InitRefund");
    const refundLovelace = currentUtxo.value.lovelace ?? PROCEED_FEE;

    const builtTx = await this.txBuilder.build(
      [
        spend.plutus({
          utxo: currentUtxo,
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
        }),
        mint.plutus({
          script: this.blueprint.script,
          redeemer: { data: redeemerData },
          assets: { [stt.assetNameHex]: -1n },
        }),
        output({
          address: sellerPayoutAddress,
          value: { lovelace: refundLovelace },
          label: "seller_refund",
        }),
        guard.pubKey({ keyHash: oldDatum.seller }),
      ],
      { payer },
    );

    return {
      unsignedTxHex: builtTx.tx,
      txHash: builtTx.txHash,
      sttUnit: stt.unit,
      requiredSigners: [oldDatum.seller],
      metrics: extractMetrics(builtTx),
      builtTx,
    };
  }

  /**
   * Resolves a script UTxO from direct `utxo`, `utxoRef` (`txHash#index`), or `sttUnit`.
   */
  async resolveScriptUtxo(locator: ScriptUtxoLocator): Promise<Utxo> {
    if (locator.utxo !== undefined) {
      return toUtxo(locator.utxo);
    }

    if (locator.utxoRef !== undefined) {
      if (!this.provider) {
        throw new Error("A provider is required to resolve a script UTxO by utxoRef");
      }
      const { txHash, outputIndex } = parseUtxoRef(locator.utxoRef);
      const utxos = await this.provider.fetchUTxOs(txHash, outputIndex);
      const match = utxos.find(
        (u) => u.input.txHash === txHash && u.input.outputIndex === outputIndex,
      );
      if (!match) {
        throw new Error(`Script UTxO ${txHash}#${outputIndex} not found on-chain`);
      }
      return toUtxo(match);
    }

    if (locator.sttUnit !== undefined) {
      if (!this.provider) {
        throw new Error("A provider is required to resolve a script UTxO by sttUnit");
      }
      const utxos = await this.provider.fetchAddressUTxOs(
        this.blueprint.scriptAddress,
        locator.sttUnit,
      );
      if (utxos.length === 0) {
        throw new Error(
          `No live UTxO carrying STT "${locator.sttUnit}" found at ${this.blueprint.scriptAddress}`,
        );
      }
      if (utxos.length > 1) {
        throw new Error(
          `Expected exactly 1 UTxO carrying STT "${locator.sttUnit}", found ${utxos.length}`,
        );
      }
      return toUtxo(utxos[0]!);
    }

    throw new Error(
      "Must provide one of `utxo`, `utxoRef`, or `sttUnit` to locate the script UTxO",
    );
  }

  private decodeUtxoDatum(utxo: Utxo): BpmnEnactDatum {
    if (!utxo.datum || utxo.datum.type !== "inline") {
      throw new Error(
        `Script UTxO ${utxo.txHash}#${utxo.outputIndex} does not carry an inline BpmnEnactDatum`,
      );
    }
    return decodeBpmnEnactDatum(utxo.datum.data.content);
  }

  private resolveSellerAddress(expectedSellerPkh: string, sellerAddress?: string): string {
    if (sellerAddress) {
      const providedPkh = resolvePubKeyHash(sellerAddress, "sellerAddress");
      if (providedPkh !== expectedSellerPkh) {
        throw new Error(
          `sellerAddress payment key hash (${providedPkh}) does not match datum.seller (${expectedSellerPkh})`,
        );
      }
      return sellerAddress;
    }
    return enterpriseAddressFromPubKeyHash(expectedSellerPkh, this.blueprint.network);
  }
}
