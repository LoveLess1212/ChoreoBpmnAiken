import { BlockfrostProvider, type Provider } from "@meshsdk/core";
import type { SupportedNetwork } from "../contract/types.js";

export interface ProviderFactoryOptions {
  network: SupportedNetwork;
  blockfrostApiKey?: string;
  customProvider?: Provider;
}

/**
 * Pluggable Mesh provider factory.
 * Uses `customProvider` when supplied, otherwise instantiates `BlockfrostProvider`
 * if `blockfrostApiKey` is configured. Returns `undefined` when unconfigured (offline mode).
 */
export function createProvider(options: ProviderFactoryOptions): Provider | undefined {
  if (options.customProvider) {
    return options.customProvider;
  }

  if (options.blockfrostApiKey) {
    return new BlockfrostProvider(options.blockfrostApiKey);
  }

  return undefined;
}
