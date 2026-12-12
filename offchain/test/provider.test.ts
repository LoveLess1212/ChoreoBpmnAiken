import { BlockfrostProvider, KoiosProvider, type Provider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { createProvider, loadEnv, parseProvider } from "../src/index.js";

describe("env and provider config", () => {
  it("parses PROVIDER values and rejects invalid ones", () => {
    expect(parseProvider(undefined)).toBeUndefined();
    expect(parseProvider("  ")).toBeUndefined();
    expect(parseProvider("koios")).toBe("koios");
    expect(parseProvider(" KOIOS ")).toBe("koios");
    expect(parseProvider("blockfrost")).toBe("blockfrost");
    expect(() => parseProvider("invalid")).toThrow(/Invalid PROVIDER/);
  });

  it("loads koios and blockfrost fields from env", () => {
    const cfg = loadEnv({
      NETWORK: "preprod",
      PROVIDER: "koios",
      KOIOS_API_KEY: "test-koios-jwt",
      BLOCKFROST_API_KEY: "preprodTestKey",
      PORT: "3005",
    });

    expect(cfg).toEqual({
      network: "preprod",
      provider: "koios",
      koiosApiKey: "test-koios-jwt",
      blockfrostApiKey: "preprodTestKey",
      port: 3005,
    });
  });

  it("creates KoiosProvider on public tier when PROVIDER=koios without key", () => {
    const provider = createProvider({
      network: "preprod",
      provider: "koios",
    });
    expect(provider).toBeInstanceOf(KoiosProvider);
  });

  it("creates KoiosProvider when koiosApiKey is provided (auto-detect)", () => {
    const provider = createProvider({
      network: "mainnet",
      koiosApiKey: "my-koios-token",
      blockfrostApiKey: "mainnetFallbackKey",
    });
    expect(provider).toBeInstanceOf(KoiosProvider);
  });

  it("falls back to BlockfrostProvider when only blockfrostApiKey is set", () => {
    const provider = createProvider({
      network: "preprod",
      blockfrostApiKey: "preprodTestKey",
    });
    expect(provider).toBeInstanceOf(BlockfrostProvider);
  });

  it("throws when PROVIDER=blockfrost is set without BLOCKFROST_API_KEY", () => {
    expect(() =>
      createProvider({
        network: "preprod",
        provider: "blockfrost",
      }),
    ).toThrow(/BLOCKFROST_API_KEY is missing/);
  });

  it("prefers customProvider over env providers and returns undefined when unconfigured", () => {
    const fakeProvider = {} as Provider;
    expect(
      createProvider({
        network: "preprod",
        provider: "koios",
        customProvider: fakeProvider,
      }),
    ).toBe(fakeProvider);

    expect(createProvider({ network: "preprod" })).toBeUndefined();
  });
});
