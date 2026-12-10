import { blake2b } from "@noble/hashes/blake2";
import {
  byteString,
  conStr0,
  conStr1,
  deserializeAddress,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  serializeAddressObj,
  toUtxo,
  type PubKeyAddress,
  type UtxoInput,
} from "@meshsdk/core";
import { randomBytes } from "node:crypto";
import {
  ENACT_ACTION_INDEX,
  type BpmnEnactDatum,
  type BpmnEnactDatumData,
  type EnactAction,
  type EnactActionData,
  type MOption,
  type NodeState,
  type NodeStateData,
  type SttAssetInfo,
  type SupportedNetwork,
  type UtxoRef,
} from "./types.js";
import { getNetworkId } from "./blueprint.js";

const HEX_REGEX = /^[0-9a-fA-F]*$/;
const PKH_BYTES = 28;
const IPFS_CID_MIN_BYTES = 32;
const IPFS_CID_MAX_BYTES = 64;
const MAX_ASSET_NAME_BYTES = 32;

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/**
 * Validates that `value` is an even-length hex string (optionally stripping a leading `0x`)
 * and optionally checks its exact byte length.
 */
export function ensureHexHash(
  value: string,
  fieldName = "hash",
  expectedBytes?: number,
): string {
  const normalized = value.startsWith("0x") ? value.slice(2) : value;
  if (normalized.length % 2 !== 0 || !HEX_REGEX.test(normalized)) {
    throw new Error(
      `Invalid ${fieldName}: expected even-length hex string, received "${value}"`,
    );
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
  const addressObj: PubKeyAddress = conStr0([
    conStr0([byteString(pkh)]),
    conStr1([]),
  ]);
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

export function encodeOptionList(items?: string[]): MOption<string[]> {
  if (items === undefined) {
    return mConStr1([]);
  }
  return mConStr0([items.map((item, idx) => ensureHexHash(item, `list[${idx}]`))]);
}

export function encodeOptionBytes(hex?: string): MOption<string> {
  if (hex === undefined) {
    return mConStr1([]);
  }
  return mConStr0([ensureHexHash(hex, "bytes")]);
}

/**
 * Encodes a `NodeState` into Mesh Plutus Data (`ConStr0([current, Option<List>, Option<List>])`).
 */
export function encodeNodeState(state: NodeState): NodeStateData {
  return mConStr0([
    ensureHexHash(state.current, "workflow.current"),
    encodeOptionList(state.incoming),
    encodeOptionList(state.outgoing),
  ]);
}

/**
 * Encodes a `BpmnEnactDatum` into Mesh Plutus Data (`ConStr0`, 7 fields).
 */
export function encodeBpmnEnactDatum(datum: BpmnEnactDatum): BpmnEnactDatumData {
  const buyer = ensureHexHash(datum.buyer, "buyer", PKH_BYTES);
  const seller = ensureHexHash(datum.seller, "seller", PKH_BYTES);
  const thirdParty = datum.thirdParty.map((pkh, idx) =>
    ensureHexHash(pkh, `thirdParty[${idx}]`, PKH_BYTES),
  );
  const workflow = encodeNodeState(datum.workflow);
  const artifactCid: MOption<string> = encodeOptionBytes(
    datum.artifactCid !== undefined ? encodeIpfsCid(datum.artifactCid) : undefined,
  );
  const hashBpmn = ensureHexHash(datum.hashBpmn, "hashBpmn");

  if (datum.proceed < 0n) {
    throw new Error(`Invalid proceed: expected non-negative bigint, got ${datum.proceed}`);
  }

  return mConStr0([
    buyer,
    seller,
    thirdParty,
    workflow,
    artifactCid,
    hashBpmn,
    datum.proceed,
  ]);
}

/**
 * Encodes an `EnactActions` redeemer into Mesh Plutus Data (`ConStr(index, [])`).
 */
export function encodeEnactAction(action: EnactAction): EnactActionData {
  const index = ENACT_ACTION_INDEX[action];
  if (index === undefined) {
    throw new Error(`Unknown EnactAction: "${String(action)}"`);
  }
  return mConStr(index, []);
}

// --- Decoding helpers (supports CBOR hex, Mesh JSON Plutus Data, and Mesh Data) ---

function readConstructor(raw: unknown, label: string): { index: number; fields: unknown[] } {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`Expected constructor object for ${label}`);
  }
  const obj = raw as Record<string, unknown>;
  const index =
    typeof obj.constructor === "number"
      ? obj.constructor
      : typeof obj.constructor === "bigint"
        ? Number(obj.constructor)
        : typeof obj.alternative === "number"
          ? obj.alternative
          : typeof obj.alternative === "bigint"
            ? Number(obj.alternative)
            : undefined;
  if (index === undefined || !Array.isArray(obj.fields)) {
    throw new Error(`Malformed Plutus constructor for ${label}`);
  }
  return { index, fields: obj.fields };
}

function readBytes(raw: unknown, label: string): string {
  if (typeof raw === "string") {
    return ensureHexHash(raw, label);
  }
  if (typeof raw === "object" && raw !== null && typeof (raw as { bytes?: unknown }).bytes === "string") {
    return ensureHexHash((raw as { bytes: string }).bytes, label);
  }
  throw new Error(`Expected Plutus bytes for ${label}`);
}

function readInt(raw: unknown, label: string): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") return BigInt(raw);
  if (typeof raw === "object" && raw !== null && "int" in raw) {
    const val = (raw as { int: unknown }).int;
    if (typeof val === "bigint") return val;
    if (typeof val === "number" || typeof val === "string") return BigInt(val);
  }
  throw new Error(`Expected Plutus integer for ${label}`);
}

function readList(raw: unknown, label: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "object" && raw !== null && Array.isArray((raw as { list?: unknown }).list)) {
    return (raw as { list: unknown[] }).list;
  }
  throw new Error(`Expected Plutus list for ${label}`);
}

function decodeOption<T>(
  raw: unknown,
  label: string,
  decodeSome: (value: unknown) => T,
): T | undefined {
  const { index, fields } = readConstructor(raw, label);
  if (index === 1) {
    if (fields.length !== 0) {
      throw new Error(`Expected 0 fields for None in ${label}, got ${fields.length}`);
    }
    return undefined;
  }
  if (index === 0) {
    if (fields.length !== 1) {
      throw new Error(`Expected 1 field for Some in ${label}, got ${fields.length}`);
    }
    return decodeSome(fields[0]);
  }
  throw new Error(`Invalid Option constructor index ${index} for ${label}`);
}

/**
 * Decodes a `NodeState` from CBOR hex, Mesh JSON Plutus Data, or Mesh `Data`.
 */
export function decodeNodeState(plutusData: string | Record<string, unknown>): NodeState {
  const parsed =
    typeof plutusData === "string" ? deserializeDatum(plutusData) : plutusData;
  const { index, fields } = readConstructor(parsed, "NodeState");
  if (index !== 0 || fields.length !== 3) {
    throw new Error(
      `Invalid NodeState: expected constructor 0 with 3 fields, got constructor ${index} with ${fields.length} fields`,
    );
  }
  const current = readBytes(fields[0], "NodeState.current");
  const incoming = decodeOption(fields[1], "NodeState.incoming", (v) =>
    readList(v, "NodeState.incoming").map((item, i) =>
      readBytes(item, `NodeState.incoming[${i}]`),
    ),
  );
  const outgoing = decodeOption(fields[2], "NodeState.outgoing", (v) =>
    readList(v, "NodeState.outgoing").map((item, i) =>
      readBytes(item, `NodeState.outgoing[${i}]`),
    ),
  );

  return {
    current,
    ...(incoming !== undefined ? { incoming } : {}),
    ...(outgoing !== undefined ? { outgoing } : {}),
  };
}

/**
 * Decodes a `BpmnEnactDatum` from CBOR hex, Mesh JSON Plutus Data (from `deserializeDatum`),
 * or Mesh `Data` (from `encodeBpmnEnactDatum`).
 */
export function decodeBpmnEnactDatum(
  plutusData: string | Record<string, unknown>,
): BpmnEnactDatum {
  const parsed =
    typeof plutusData === "string" ? deserializeDatum(plutusData) : plutusData;
  const { index, fields } = readConstructor(parsed, "BpmnEnactDatum");
  if (index !== 0 || fields.length !== 7) {
    throw new Error(
      `Invalid BpmnEnactDatum: expected constructor 0 with 7 fields, got constructor ${index} with ${fields.length} fields`,
    );
  }

  const buyer = ensureHexHash(readBytes(fields[0], "BpmnEnactDatum.buyer"), "buyer", PKH_BYTES);
  const seller = ensureHexHash(readBytes(fields[1], "BpmnEnactDatum.seller"), "seller", PKH_BYTES);
  const thirdParty = readList(fields[2], "BpmnEnactDatum.thirdParty").map((item, i) =>
    ensureHexHash(readBytes(item, `thirdParty[${i}]`), `thirdParty[${i}]`, PKH_BYTES),
  );
  const workflow = decodeNodeState(fields[3] as Record<string, unknown>);
  const artifactCid = decodeOption(fields[4], "BpmnEnactDatum.artifactCid", (v) =>
    readBytes(v, "BpmnEnactDatum.artifactCid"),
  );
  const hashBpmn = readBytes(fields[5], "BpmnEnactDatum.hashBpmn");
  const proceed = readInt(fields[6], "BpmnEnactDatum.proceed");

  return {
    buyer,
    seller,
    thirdParty,
    workflow,
    ...(artifactCid !== undefined ? { artifactCid } : {}),
    hashBpmn,
    proceed,
  };
}

/**
 * Mirrors `is_next_task_valid` in `lib/helper/helper.ak`:
 * - `oldTask.outgoing` must be `Some` and contain `newTask.current`
 * - `newTask.incoming` must be `Some` and contain `oldTask.current`
 */
export function isNextTaskValid(oldTask: NodeState, newTask: NodeState): boolean {
  if (!oldTask.outgoing || !newTask.incoming) {
    return false;
  }
  const oldCurrent = ensureHexHash(oldTask.current, "oldTask.current");
  const newCurrent = ensureHexHash(newTask.current, "newTask.current");
  const oldOutgoing = oldTask.outgoing.map((h) => ensureHexHash(h, "oldTask.outgoing"));
  const newIncoming = newTask.incoming.map((h) => ensureHexHash(h, "newTask.incoming"));
  return oldOutgoing.includes(newCurrent) && newIncoming.includes(oldCurrent);
}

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
    } else if (raw.length > 0 && raw.length % 2 === 0 && HEX_REGEX.test(raw) && raw.length <= MAX_ASSET_NAME_BYTES * 2) {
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

  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 STT token under policy ${normalizedPolicy} in UTxO ${normalizedUtxo.txHash}#${normalizedUtxo.outputIndex}, found ${matches.length}`,
    );
  }

  const token = matches[0]!;
  if (token.quantity !== 1n) {
    throw new Error(
      `Expected STT quantity 1n for ${token.unit}, found ${token.quantity}n`,
    );
  }

  const assetNameHex = token.unit.slice(normalizedPolicy.length);
  return {
    policyId: normalizedPolicy,
    assetNameHex,
    unit: token.unit,
  };
}
