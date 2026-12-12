import { BlockfrostProvider, KoiosProvider, type Provider } from "@meshsdk/core";
import type { SupportedNetwork } from "../contract/types.js";
import type { ProviderType } from "./env.js";

export interface ProviderFactoryOptions {
  network: SupportedNetwork;
  provider?: ProviderType;
  koiosApiKey?: string;
  blockfrostApiKey?: string;
  customProvider?: Provider;
}

type KoiosNetwork = "api" | "preprod" | "preview";

function toKoiosNetwork(network: SupportedNetwork): KoiosNetwork {
  return network === "mainnet" ? "api" : network;
}

function createKoiosProvider(network: SupportedNetwork, apiKey?: string): KoiosProvider {
  const koiosNetwork = toKoiosNetwork(network);
  // KoiosProvider only attaches an Authorization header when the 2nd arg is a string;
  // omit it for Koios public-tier access when no API key is configured.
  return apiKey
    ? new KoiosProvider(koiosNetwork, apiKey)
    : new KoiosProvider(koiosNetwork, undefined as unknown as string);
}

/**
 * Pluggable Mesh provider factory.
 * Resolution order:
 * 1. `customProvider` when supplied.
 * 2. Explicit `provider` (`"koios"` or `"blockfrost"`).
 * 3. Auto-detect: `KoiosProvider` if `koiosApiKey` is set, else `BlockfrostProvider` if
 *    `blockfrostApiKey` is set.
 * 4. `undefined` when unconfigured (offline mode).
 */
export function createProvider(options: ProviderFactoryOptions): Provider | undefined {
  if (options.customProvider) {
    return options.customProvider;
  }

  if (options.provider === "koios") {
    return createKoiosProvider(options.network, options.koiosApiKey);
  }

  if (options.provider === "blockfrost") {
    if (!options.blockfrostApiKey) {
      throw new Error('PROVIDER is set to "blockfrost" but BLOCKFROST_API_KEY is missing');
    }
    return new BlockfrostProvider(options.blockfrostApiKey);
  }

  if (options.koiosApiKey) {
    return createKoiosProvider(options.network, options.koiosApiKey);
  }

  if (options.blockfrostApiKey) {
    return new BlockfrostProvider(options.blockfrostApiKey);
  }

  return undefined;
}
