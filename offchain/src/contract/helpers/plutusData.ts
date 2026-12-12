import { mConStr0, mConStr1 } from "@meshsdk/core";
import type { MOption } from "../types.js";
import { ensureHexHash } from "./primitives.js";

// --- Mesh Plutus Data encoding helpers ---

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

// --- JSON Plutus Data decoding helpers (output of Mesh `deserializeDatum`) ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readConstructor(raw: unknown, label: string): { index: number; fields: unknown[] } {
  if (!isRecord(raw) || !Array.isArray(raw.fields)) {
    throw new Error(`Malformed Plutus constructor for ${label}`);
  }
  const index =
    typeof raw.constructor === "number"
      ? raw.constructor
      : typeof raw.constructor === "bigint"
        ? Number(raw.constructor)
        : undefined;
  if (index === undefined) {
    throw new Error(`Malformed Plutus constructor for ${label}`);
  }
  return { index, fields: raw.fields };
}

export function readBytes(raw: unknown, label: string): string {
  if (isRecord(raw) && typeof raw.bytes === "string") {
    return ensureHexHash(raw.bytes, label);
  }
  throw new Error(`Expected Plutus bytes for ${label}`);
}

export function readInt(raw: unknown, label: string): bigint {
  if (isRecord(raw) && "int" in raw) {
    const val = raw.int;
    if (typeof val === "bigint") return val;
    if (typeof val === "number" || typeof val === "string") return BigInt(val);
  }
  throw new Error(`Expected Plutus integer for ${label}`);
}

export function readList(raw: unknown, label: string): unknown[] {
  if (isRecord(raw) && Array.isArray(raw.list)) {
    return raw.list;
  }
  throw new Error(`Expected Plutus list for ${label}`);
}

export function decodeOption<T>(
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
