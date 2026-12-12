import { decodeIpfsCidToUtf8, encodeIpfsCid } from "../contract/helpers/primitives.js";

export interface ResolvedArtifact {
  /** Original artifact reference supplied by the caller. */
  reference: string;
  /** Validated hex-encoded CID bytes (`32..64` bytes) ready for on-chain datum storage. */
  cidHex: string;
  /** UTF-8 representation of the CID bytes (e.g. `Qm...` or `bafy...`). */
  cidUtf8: string;
}

/**
 * Extensibility seam for resolving BPMN task artifacts into validated `[32..64]`-byte IPFS CIDs.
 * Future adapters can pin payloads to IPFS / Pinata / Kubo before returning the CID.
 */
export interface IArtifactResolver {
  resolveCid(reference: string): Promise<ResolvedArtifact>;
}

/**
 * Default adapter that accepts an existing IPFS CID (UTF-8 or hex) and validates its byte length
 * against the on-chain `is_valid_ipfs_cid` `[32..64]` constraint.
 */
export class PassthroughCidResolver implements IArtifactResolver {
  async resolveCid(reference: string): Promise<ResolvedArtifact> {
    if (typeof reference !== "string" || reference.trim().length === 0) {
      throw new Error("artifactCid must be a non-empty string");
    }
    const trimmed = reference.trim();
    const cidHex = encodeIpfsCid(trimmed);
    const cidUtf8 = decodeIpfsCidToUtf8(cidHex);
    return {
      reference: trimmed,
      cidHex,
      cidUtf8,
    };
  }
}
