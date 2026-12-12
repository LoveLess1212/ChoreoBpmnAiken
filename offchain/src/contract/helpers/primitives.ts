import {
  byteString,
  conStr0,
  conStr1,
  deserializeAddress,
  type PubKeyAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import { blake2b } from "@noble/hashes/blake2";
import { getNetworkId } from "../blueprint.js";
import type { SupportedNetwork } from "../types.js";

export const HEX_REGEX = /^[0-9a-fA-F]*$/;
export const PKH_BYTES = 28;
const IPFS_CID_MIN_BYTES = 32;
const IPFS_CID_MAX_BYTES = 64;

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/**
 * Validates that `value` is an even-length hex string (optionally stripping a leading `0x`)
 * and optionally checks its exact byte length.
 */
export function ensureHexHash(value: string, fieldName = "hash", expectedBytes?: number): string {
  const normalized = value.startsWith("0x") ? value.slice(2) : value;
  if (normalized.length % 2 !== 0 || !HEX_REGEX.test(normalized)) {
    throw new Error(`Invalid ${fieldName}: expected even-length hex string, received "${value}"`);
  }
  const byteLength = normalized.length / 2;
  if (expectedBytes !== undefined && byteLength !== expectedBytes) {
    throw new Error(
      `Invalid ${fieldName}: expected ${expectedBytes} bytes (${expectedBytes * 2} hex chars), received ${byteLength} bytes`,
    );
  }
  return normalized.toLowerCase();
}

/**
 * Computes a 32-byte Blake2b-256 hex digest for a human-readable identifier (e.g. BPMN task ID).
 */
export function hashIdentifier(id: string): string {
  const digest = blake2b(new TextEncoder().encode(id), { dkLen: 32 });
  return bytesToHex(digest);
}

/**
 * Resolves a Bech32 Cardano address or a 28-byte hex payment key hash into a normalized 28-byte hex PKH.
 */
export function resolvePubKeyHash(addressOrPkh: string, fieldName = "address"): string {
  const trimmed = addressOrPkh.trim();
  if (/^(0x)?[0-9a-fA-F]{56}$/.test(trimmed)) {
    return ensureHexHash(trimmed, fieldName, PKH_BYTES);
  }
  const { pubKeyHash } = deserializeAddress(trimmed);
  if (!pubKeyHash) {
    throw new Error(
      `Invalid ${fieldName}: address "${addressOrPkh}" does not contain a payment verification key hash`,
    );
  }
  return ensureHexHash(pubKeyHash, fieldName, PKH_BYTES);
}

/**
 * Derives an enterprise Bech32 address (`addr_test1v...` or `addr1v...`) from a 28-byte payment key hash.
 */
export function enterpriseAddressFromPubKeyHash(
  pubKeyHash: string,
  network: SupportedNetwork = "preprod",
): string {
  const pkh = ensureHexHash(pubKeyHash, "pubKeyHash", PKH_BYTES);
  const addressObj: PubKeyAddress = conStr0([conStr0([byteString(pkh)]), conStr1([])]);
  return serializeAddressObj(addressObj, getNetworkId(network));
}

/**
 * Encodes an IPFS CID (UTF-8 string such as CIDv0 `Qm...` or CIDv1 `bafy...`, or raw hex)
 * into hex bytes and asserts `32 <= byteLength <= 64` (matching `is_valid_ipfs_cid` in `helper.ak`).
 */
export function encodeIpfsCid(cid: string): string {
  if (!cid || cid.trim().length === 0) {
    throw new Error("Invalid IPFS CID: value cannot be empty");
  }

  let hex: string;
  if (cid.startsWith("0x")) {
    hex = ensureHexHash(cid, "artifactCid");
  } else if (
    cid.length >= IPFS_CID_MIN_BYTES * 2 &&
    cid.length <= IPFS_CID_MAX_BYTES * 2 &&
    cid.length % 2 === 0 &&
    HEX_REGEX.test(cid)
  ) {
    hex = cid.toLowerCase();
  } else {
    hex = Buffer.from(cid, "utf8").toString("hex");
  }

  const byteLength = hex.length / 2;
  if (byteLength < IPFS_CID_MIN_BYTES || byteLength > IPFS_CID_MAX_BYTES) {
    throw new Error(
      `Invalid IPFS CID length: expected [${IPFS_CID_MIN_BYTES}..${IPFS_CID_MAX_BYTES}] bytes, got ${byteLength} bytes`,
    );
  }
  return hex;
}

/**
 * Decodes a hex-encoded IPFS CID back to a UTF-8 string.
 */
export function decodeIpfsCidToUtf8(cidHex: string): string {
  const normalized = ensureHexHash(cidHex, "artifactCid");
  return Buffer.from(normalized, "hex").toString("utf8");
}
