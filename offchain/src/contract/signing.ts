import {
  TxBuilder,
  type BuiltTx,
  type ISubmitter,
  type Signer,
} from "@meshsdk/core";
import type { SupportedNetwork } from "./types.js";

/**
 * Any wallet supporting CIP-30 / Mesh partial signing (`signTx(txHex, true)`).
 */
export interface PartialSignCapableWallet {
  signTx(txHex: string, partialSign?: boolean): Promise<string>;
}

export interface MergeWitnessesResult {
  signedTxHex: string;
  txHash: string;
  signedKeyHashes: string[];
}

/**
 * Partially signs an unsigned or partially-signed transaction CBOR hex with a single wallet
 * (CIP-30 `wallet.signTx(txHex, true)` or `MeshWallet.signTx(txHex, true)`).
 */
export async function partialSignTx(
  txHex: string,
  wallet: PartialSignCapableWallet,
): Promise<string> {
  return wallet.signTx(txHex, true);
}

/**
 * Cryptographically verifies and merges partial signed transactions or witness set CBOR hexes
 * onto an unsigned transaction CBOR hex using Mesh 2.0's `TxBuilder.fromCbor(..., { blind: true })`.
 */
export async function mergeSignedTxWitnesses(
  unsignedTxHex: string,
  witnessesOrPartialTxs: string[],
  network: SupportedNetwork = "preprod",
): Promise<MergeWitnessesResult> {
  if (witnessesOrPartialTxs.length === 0) {
    throw new Error("At least one partial signed transaction or witness set is required");
  }

  const coldBuilder = new TxBuilder({ network });
  const blindTx = await coldBuilder.fromCbor(unsignedTxHex, { blind: true });
  await blindTx.addWitnesses(...witnessesOrPartialTxs);

  return {
    signedTxHex: blindTx.partialTx,
    txHash: blindTx.txHash,
    signedKeyHashes: [...blindTx.signedKeyHashes],
  };
}

/**
 * Submits a fully signed transaction CBOR hex through an `ISubmitter` (e.g. BlockfrostProvider or wallet).
 */
export async function submitSignedTx(
  signedTxHex: string,
  submitter: ISubmitter,
): Promise<string> {
  return submitter.submitTx(signedTxHex);
}

/**
 * Co-signs an in-process `BuiltTx` with one or more Mesh 2.0 signers (e.g. `[sellerWallet, buyerWallet]`).
 */
export async function signBuiltTx(
  builtTx: BuiltTx,
  signers: Signer | Signer[],
  partial = false,
): Promise<BuiltTx> {
  return builtTx.sign({ signers, partial });
}

/**
 * Research / server-managed flow: co-signs a `BuiltTx` with all required signers and submits it directly.
 */
export async function signAndSubmitBuiltTx(
  builtTx: BuiltTx,
  signers: Signer | Signer[],
  submitter?: ISubmitter,
): Promise<{ txHash: string; signedTxHex: string; builtTx: BuiltTx }> {
  await builtTx.sign({ signers, partial: false });
  await builtTx.submit(submitter ? { submitter } : undefined);

  const signedTxHex = builtTx.signedTx;
  if (!signedTxHex) {
    throw new Error("Transaction is missing required signatures after co-signing");
  }

  return {
    txHash: builtTx.txHash,
    signedTxHex,
    builtTx,
  };
}
