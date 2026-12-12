---
name: mesh-v2-offchain-testing
description: >-
  Use when writing, debugging, or extending Mesh SDK v2.0 (@meshsdk/core)
  Plutus V3 transaction builders, mock providers, or offline Scalus evaluation
  tests in offchain/.
---

# Mesh SDK v2.0 + Plutus V3 Offline Testing Cheatsheet

## 1. Mesh v2 `Utxo` Inline Datum Shape
When converting a Mesh v2 `Utxo` (e.g., from `builtTx.outputs`) into a Mesh v1 `UTxO` for mock providers or JSON payloads, check `utxo.datum.data.type === "CBOR"` (not `.format`):

```ts
const plutusData =
  utxo.datum && utxo.datum.type === "inline" && utxo.datum.data.type === "CBOR"
    ? utxo.datum.data.content
    : undefined;
```

## 2. `Provider` vs `ISubmitter` Type Narrowing
In `@meshsdk/core` v2, `Provider.submitTx` is optional, so `Provider` is not directly assignable to `ISubmitter`. Narrow at runtime before passing a provider as a submitter:

```ts
const submitter =
  provider && typeof provider.submitTx === "function"
    ? { submitTx: provider.submitTx.bind(provider) }
    : undefined;
```

## 3. Offline Plutus V3 Scalus Evaluation with a Mock Provider
`EnactBpmnContract` only supplies default protocol parameters and cost models automatically when `provider === undefined`. When injecting a mock `Provider` (for example in Express API smoke tests), explicitly pass:
- `params: DEFAULT_PROTOCOL_PARAMETERS`
- `costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST]`

This keeps Scalus Plutus V3 evaluation 100% offline with zero network calls while still exercising `fetchAddressUTxOs`, `fetchUTxOs`, and `submitTx`.

## 4. Verification
After editing builders, services, or tests:
1. Run `npm --prefix offchain run typecheck`
2. Run `npm --prefix offchain test`
