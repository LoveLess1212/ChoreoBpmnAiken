---
description: Architecture, protocol invariants, and verification commands for ChoreoBpmnAiken (onchain Aiken Plutus V3 + offchain Mesh v2.0 TypeScript).
---

# ChoreoBpmnAiken Workspace Rules

## Repository Structure
- `onchain/` — Aiken Plutus V3 smart contract (`validators/validatorv2.ak`, `lib/constant/typev2.ak`, `plutus.json`).
- `offchain/` — Node.js/TypeScript ESM (`"type": "module"`) package split into two layers:
  - **Layer 1 (`offchain/src/contract/`)**: Pure TypeScript Core SDK with **zero HTTP/Express dependencies** so future Preprod/research benchmark scripts can import `offchain/src/index.ts` directly.
  - **Layer 2 (`offchain/src/config/`, `ports/`, `service/`, `api/`)**: Config, `ICaseStore`/`IArtifactResolver` ports, `EnactmentService`, and Express REST API.

## Protocol & Code Invariants
- **Single Blueprint Source**: Import `onchain/plutus.json` directly from `offchain/src/contract/blueprint.ts`. Never duplicate `plutus.json` inside `offchain/`.
- **State Thread Token (STT)**: `policyId == scriptHash`; mint `+1n` on `Start`, carry `1n` on `Task`, burn `-1n` on `Compensated`, `Uncompensated`, and `InitRefund`.
- **Seller Payer**: Seller is always the default fee and collateral payer (satisfying on-chain `any_input_from`); Buyer contributes 0 UTxOs (signature only).
- **Proceed & CID Constraints**: Locked proceed is `2_000_000n` lovelace (`PROCEED_FEE`); IPFS CID bytes must be `32..64` bytes.
- **TypeScript ESM Imports**: Use `.js` extensions on all relative imports inside `offchain/src/` and `offchain/test/`.

## Verification Commands
- On-chain: `aiken check` and `aiken build` (in `onchain/`)
- Off-chain: `npm --prefix offchain run typecheck` and `npm --prefix offchain test`
