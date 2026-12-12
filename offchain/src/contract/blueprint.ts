import {
  applyCborEncoding,
  resolveScriptHash,
  serializePlutusScript,
  type PlutusScript,
} from "@meshsdk/core";
import blueprintJson from "../../../onchain/plutus.json" with { type: "json" };
import type { EnactBpmnBlueprint, SupportedNetwork } from "./types.js";

/** Locked proceed amount in lovelace (matches `proceed_fee` in `onchain/lib/constant/value.ak`). */
export const PROCEED_FEE = 2_000_000n;

const VALIDATOR_TITLE_SPEND = "validatorv2.enact_bpmn.spend";
const VALIDATOR_TITLE_MINT = "validatorv2.enact_bpmn.mint";

interface BlueprintValidator {
  title: string;
  compiledCode: string;
  hash: string;
}

interface PlutusBlueprint {
  validators: BlueprintValidator[];
}

export function getNetworkId(network: SupportedNetwork): 0 | 1 {
  return network === "mainnet" ? 1 : 0;
}

/**
 * Extracts the compiled Plutus V3 `validatorv2.enact_bpmn` script directly from `onchain/plutus.json`,
 * derives its `policyId` (= `scriptHash`), and computes the network-aware `scriptAddress`.
 */
export function getEnactBpmnBlueprint(
  network: SupportedNetwork = "preprod",
): EnactBpmnBlueprint {
  const blueprint = blueprintJson as PlutusBlueprint;
  const validator =
    blueprint.validators.find((v) => v.title === VALIDATOR_TITLE_SPEND) ??
    blueprint.validators.find((v) => v.title === VALIDATOR_TITLE_MINT);

  if (!validator) {
    throw new Error(
      `Validator "${VALIDATOR_TITLE_SPEND}" not found in onchain/plutus.json`,
    );
  }

  const scriptCbor = applyCborEncoding(validator.compiledCode);
  const script: PlutusScript = {
    code: scriptCbor,
    version: "V3",
  };

  const scriptHash = resolveScriptHash(scriptCbor, "V3");
  if (scriptHash !== validator.hash) {
    throw new Error(
      `Derived script hash (${scriptHash}) does not match blueprint hash (${validator.hash})`,
    );
  }

  const networkId = getNetworkId(network);
  const { address: scriptAddress } = serializePlutusScript(
    script,
    undefined,
    networkId,
  );

  return {
    network,
    networkId,
    script,
    scriptCbor,
    scriptHash,
    policyId: scriptHash,
    scriptAddress: String(scriptAddress),
  };
}
