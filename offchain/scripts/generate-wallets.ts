import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshWallet } from "@meshsdk/core";
import { getNetworkId, parseNetwork, resolvePubKeyHash } from "../src/index.js";

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function getArgValue(prefix: string): string | undefined {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

function upsertEnvVar(content: string, key: string, value: string): string {
  const line = `${key}="${value}"`;
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, line);
  }
  const separator = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  return `${content}${separator}${line}\n`;
}

async function main() {
  const networkRaw = getArgValue("--network=") ?? process.env.NETWORK ?? "preprod";
  const network = parseNetwork(networkRaw);
  const networkId = getNetworkId(network);
  const writeEnv = hasFlag("--write-env");
  const force = hasFlag("--force");
  const withThirdParty = hasFlag("--with-third-party");

  const roles = withThirdParty ? ["SELLER", "BUYER", "THIRD_PARTY"] : ["SELLER", "BUYER"];
  const generated: Array<{
    role: string;
    mnemonic: string;
    address: string;
    pkh: string;
  }> = [];

  for (const role of roles) {
    const words = MeshWallet.brew() as string[];
    const wallet = new MeshWallet({
      networkId,
      key: { type: "mnemonic", words },
    });
    const address = await wallet.getChangeAddress();
    const pkh = resolvePubKeyHash(address);
    generated.push({
      role,
      mnemonic: words.join(" "),
      address,
      pkh,
    });
  }

  console.log(
    `Generated ${generated.length} wallet(s) for network=${network} (networkId=${networkId}):\n`,
  );
  for (const item of generated) {
    console.log(`${item.role}_MNEMONIC="${item.mnemonic}"`);
    console.log(`# ${item.role} address: ${item.address}`);
    console.log(`# ${item.role} pkh:     ${item.pkh}\n`);
  }

  if (!writeEnv) {
    console.log("Tip: pass --write-env to save these mnemonics into offchain/.env automatically.");
    return;
  }

  const envPath = resolve(process.cwd(), ".env");
  const envExamplePath = resolve(process.cwd(), ".env.example");
  let content = existsSync(envPath)
    ? readFileSync(envPath, "utf8")
    : existsSync(envExamplePath)
      ? readFileSync(envExamplePath, "utf8")
      : "";

  for (const item of generated) {
    const envKey = `${item.role}_MNEMONIC`;
    const existingMatch = content.match(new RegExp(`^${envKey}=(.+)$`, "m"));
    const existingVal = existingMatch?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (existingVal && !force) {
      throw new Error(
        `${envKey} is already set in ${envPath}. Refusing to overwrite funded keys; pass --force to replace.`,
      );
    }
    content = upsertEnvVar(content, envKey, item.mnemonic);
  }

  writeFileSync(envPath, content, "utf8");
  console.log(`Saved mnemonics to ${envPath}`);
  console.log("Next: fund the SELLER address with Preprod tADA from the Cardano Testnet Faucet.");
}

main().catch((err: unknown) => {
  console.error("[generate-wallets] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
