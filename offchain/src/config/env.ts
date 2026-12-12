import type { SupportedNetwork } from "../contract/types.js";

export interface EnvConfig {
  network: SupportedNetwork;
  blockfrostApiKey?: string;
  port: number;
  caseStorePath?: string;
}

const VALID_NETWORKS = new Set<SupportedNetwork>(["preprod", "preview", "mainnet"]);

export function parseNetwork(raw: string | undefined): SupportedNetwork {
  const normalized = (raw ?? "preprod").trim().toLowerCase();
  if (!VALID_NETWORKS.has(normalized as SupportedNetwork)) {
    throw new Error(`Invalid NETWORK "${raw}". Expected one of: preprod, preview, mainnet`);
  }
  return normalized as SupportedNetwork;
}

export function parsePort(raw: string | undefined): number {
  if (!raw || raw.trim() === "") {
    return 3001;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT "${raw}". Expected an integer between 1 and 65535`);
  }
  return parsed;
}

/**
 * Loads and validates typed runtime configuration from environment variables.
 */
export function loadEnv(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const network = parseNetwork(env.NETWORK);
  const blockfrostApiKey = env.BLOCKFROST_API_KEY?.trim() || undefined;
  const port = parsePort(env.PORT);
  const caseStorePath = env.CASE_STORE_PATH?.trim() || undefined;

  return {
    network,
    ...(blockfrostApiKey ? { blockfrostApiKey } : {}),
    port,
    ...(caseStorePath ? { caseStorePath } : {}),
  };
}
