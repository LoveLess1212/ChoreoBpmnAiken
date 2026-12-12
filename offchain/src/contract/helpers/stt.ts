import { randomBytes } from "node:crypto";
import { toUtxo, type UtxoInput } from "@meshsdk/core";
import type { SttAssetInfo, UtxoRef } from "../types.js";
import { ensureHexHash, HEX_REGEX, hashIdentifier } from "./primitives.js";

const MAX_ASSET_NAME_BYTES = 32;

/**
 * Derives a deterministic <= 32-byte STT asset name (hex-encoded) for a new BPMN case.
 * - `customAssetName`: hex (if `0x`-prefixed or valid even hex <= 32 bytes) or UTF-8 <= 32 bytes.
 * - `caseId`: UTF-8 hex if <= 32 bytes, else 32-byte Blake2b-256 digest.
 * - `seedUtxo`: 32-byte Blake2b-256 digest of `${txHash}#${outputIndex}`.
 * - Fallback: 32-byte random hex if none supplied.
 */
export function deriveSttAssetName(options?: {
  caseId?: string;
  seedUtxo?: UtxoRef;
  customAssetName?: string;
}): string {
  if (options?.customAssetName !== undefined) {
    const raw = options.customAssetName;
    let hex: string;
    if (raw.startsWith("0x")) {
      hex = ensureHexHash(raw, "customAssetName");
    } else if (
      raw.length > 0 &&
      raw.length % 2 === 0 &&
      HEX_REGEX.test(raw) &&
      raw.length <= MAX_ASSET_NAME_BYTES * 2
    ) {
      hex = raw.toLowerCase();
    } else {
      hex = Buffer.from(raw, "utf8").toString("hex");
    }
    if (hex.length === 0 || hex.length / 2 > MAX_ASSET_NAME_BYTES) {
      throw new Error(
        `Invalid customAssetName: must be 1..${MAX_ASSET_NAME_BYTES} bytes, got ${hex.length / 2} bytes`,
      );
    }
    return hex;
  }

  if (options?.caseId !== undefined && options.caseId.length > 0) {
    const utf8Bytes = Buffer.from(options.caseId, "utf8");
    if (utf8Bytes.length <= MAX_ASSET_NAME_BYTES) {
      return utf8Bytes.toString("hex");
    }
    return hashIdentifier(options.caseId);
  }

  if (options?.seedUtxo !== undefined) {
    const seed = `${ensureHexHash(options.seedUtxo.txHash, "seedUtxo.txHash", 32)}#${options.seedUtxo.outputIndex}`;
    return hashIdentifier(seed);
  }

  return randomBytes(16).toString("hex");
}

/**
 * Inspects a script UTxO for the exact single State Thread Token under `policyId` with quantity `1n`.
 */
export function extractSttFromUtxo(utxo: UtxoInput, policyId: string): SttAssetInfo {
  const normalizedPolicy = ensureHexHash(policyId, "policyId", 28);
  const normalizedUtxo = toUtxo(utxo);

  const matches: Array<{ unit: string; quantity: bigint }> = [];
  for (const [unit, quantity] of Object.entries(normalizedUtxo.value)) {
    if (unit === "lovelace") continue;
    if (unit.toLowerCase().startsWith(normalizedPolicy) && quantity !== 0n) {
      matches.push({ unit: unit.toLowerCase(), quantity });
    }
  }

  const token = matches[0];
  if (matches.length !== 1 || !token) {
    throw new Error(
      `Expected exactly 1 STT token under policy ${normalizedPolicy} in UTxO ${normalizedUtxo.txHash}#${normalizedUtxo.outputIndex}, found ${matches.length}`,
    );
  }
  if (token.quantity !== 1n) {
    throw new Error(`Expected STT quantity 1n for ${token.unit}, found ${token.quantity}n`);
  }

  const assetNameHex = token.unit.slice(normalizedPolicy.length);
  return {
    policyId: normalizedPolicy,
    assetNameHex,
    unit: token.unit,
  };
}
