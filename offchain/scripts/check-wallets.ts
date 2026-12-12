import "dotenv/config";
import { MeshWallet, output, TxBuilder, toUtxo, type Utxo } from "@meshsdk/core";
import { createProvider, getNetworkId, loadEnv, resolvePubKeyHash } from "../src/index.js";

const COLLATERAL_LOVELACE = 5_000_000n;

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function loadWalletFromEnv(envVar: string, networkId: 0 | 1): MeshWallet {
  const raw = process.env[envVar]?.trim();
  if (!raw) {
    throw new Error(
      `Missing ${envVar} in offchain/.env. Run "npm run wallet:generate -- --write-env" first.`,
    );
  }
  const words = raw.split(/\s+/).filter(Boolean);
  if (words.length < 12) {
    throw new Error(`${envVar} does not look like a valid mnemonic (got ${words.length} words)`);
  }
  return new MeshWallet({
    networkId,
    key: { type: "mnemonic", words },
  });
}

function formatAda(lovelace: bigint): string {
  const whole = lovelace / 1_000_000n;
  const frac = (lovelace % 1_000_000n).toString().padStart(6, "0");
  return `${whole}.${frac} ADA`;
}

async function main() {
  const env = loadEnv();
  const networkId = getNetworkId(env.network);
  const splitCollateral = hasFlag("--split-collateral");

  const sellerWallet = loadWalletFromEnv("SELLER_MNEMONIC", networkId);
  const buyerWallet = loadWalletFromEnv("BUYER_MNEMONIC", networkId);

  const sellerAddress = await sellerWallet.getChangeAddress();
  const buyerAddress = await buyerWallet.getChangeAddress();

  console.log(`Network: ${env.network} (networkId=${networkId})`);
  console.log(`Seller:  ${sellerAddress}`);
  console.log(`  PKH:   ${resolvePubKeyHash(sellerAddress)}`);
  console.log(`Buyer:   ${buyerAddress}`);
  console.log(`  PKH:   ${resolvePubKeyHash(buyerAddress)} (0 tADA required)\n`);

  const provider = createProvider({
    network: env.network,
    ...(env.provider ? { provider: env.provider } : {}),
    ...(env.koiosApiKey ? { koiosApiKey: env.koiosApiKey } : {}),
    ...(env.blockfrostApiKey ? { blockfrostApiKey: env.blockfrostApiKey } : {}),
  });

  if (!provider) {
    console.log(
      "No provider configured (set PROVIDER=koios / KOIOS_API_KEY or BLOCKFROST_API_KEY in offchain/.env); skipping on-chain UTxO check.",
    );
    return;
  }

  const rawUtxos = await provider.fetchAddressUTxOs(sellerAddress);
  const utxos: Utxo[] = rawUtxos.map(toUtxo);
  const totalLovelace = utxos.reduce((sum, u) => sum + u.value.lovelace, 0n);
  const pureAdaUtxos = utxos.filter((u) => Object.keys(u.value).length === 1);

  console.log(
    `Seller UTxOs: ${utxos.length} total (${pureAdaUtxos.length} pure-ADA), balance: ${formatAda(totalLovelace)}`,
  );
  for (const u of utxos) {
    const assetCount = Object.keys(u.value).length - 1;
    console.log(
      `  - ${u.txHash}#${u.outputIndex}: ${formatAda(u.value.lovelace)}${assetCount > 0 ? ` (+${assetCount} native asset(s))` : " (pure ADA)"}`,
    );
  }

  if (utxos.length === 0) {
    console.log(
      "\nSeller wallet is empty. Fund it at https://docs.cardano.org/cardano-testnets/tools/faucet/",
    );
    return;
  }

  if (pureAdaUtxos.length >= 2) {
    console.log("\nReady: Seller has at least 2 pure-ADA UTxOs (funding + collateral).");
    return;
  }

  if (!splitCollateral) {
    console.log(
      "\nWarning: Seller only has 1 pure-ADA UTxO. Plutus V3 transactions need a separate collateral UTxO.",
    );
    console.log(
      'Run "npm --prefix offchain run wallet:split-collateral" to split out a 5 tADA collateral UTxO.',
    );
    return;
  }

  if (totalLovelace < 10_000_000n) {
    throw new Error(
      `Insufficient Seller balance (${formatAda(totalLovelace)}) to split a 5 tADA collateral UTxO.`,
    );
  }

  const submitter =
    typeof provider.submitTx === "function"
      ? { submitTx: provider.submitTx.bind(provider) }
      : undefined;
  if (!submitter) {
    throw new Error("Configured provider does not support submitTx");
  }

  console.log(
    `\nSplitting ${formatAda(COLLATERAL_LOVELACE)} into a dedicated pure-ADA collateral UTxO...`,
  );
  const txBuilder = new TxBuilder({
    network: env.network,
    provider,
    submitter,
  });

  const builtTx = await txBuilder.build(
    [
      output({
        address: sellerAddress,
        value: { lovelace: COLLATERAL_LOVELACE },
      }),
    ],
    {
      payer: {
        changeAddress: sellerAddress,
        utxos,
      },
    },
  );

  await builtTx.sign({ signers: [sellerWallet], partial: false });
  await builtTx.submit();

  console.log(`Submitted collateral split tx: ${builtTx.txHash}`);
  console.log("Wait ~20 seconds for confirmation, then re-run wallet:check.");
}

main().catch((err: unknown) => {
  console.error("[check-wallets] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
