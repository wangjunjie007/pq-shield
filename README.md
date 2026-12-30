# PQ Shield — Post-Quantum Vault for X Layer

**Know your quantum risk. Go post-quantum.** PQ Shield checks any EVM
address for quantum exposure, lets you generate an ML-DSA-65 (FIPS 204)
vault key locally in your browser, sign a vault policy with it, and verify
that signature **on X Layer mainnet** through the chain's ML-DSA-65
verifier precompile — then anchor the policy in a live mainnet registry
and carry the proof as a soulbound credential.

Built for the **X Layer × Pump.fun Post-Quantum Ecosystem Hackathon**
(Dec 30, 2026 – Jan 6, 2027).

- **Live demo:** https://wangjunjie007.github.io/pq-shield/
- **Network:** X Layer mainnet, chainId 196 · RPC `https://rpc.xlayer.tech`

## The five steps

| Step | What happens |
|---|---|
| 01 · Checkup | Read-only quantum-exposure checkup for any EVM address. Produces a QES (Quantum Exposure Score, 0–100) from public on-chain signals; signals that cannot be measured are marked *unknown* and excluded — never guessed. |
| 02 · Keys | Generate an ML-DSA-65 key pair in the browser tab (`@noble/post-quantum`). The secret key never leaves tab memory: nothing is uploaded, nothing is written to disk. |
| 03 · Sign | Sign a vault policy (spending limits, recipient rules, key-compromise declaration) with the PQ key. The signature is a declaration of intent, stored as evidence — the policy text itself stays off-chain, only its hash is anchored. |
| 04 · Verify | Send `publicKey ‖ signature ‖ message` to the X Layer ML-DSA-65 precompile via a read-only `eth_call`. Genuine signature → `…01` (VALID); flip one byte and re-verify → `…00` (REJECTED). No wallet, transaction or gas needed. |
| 05 · Anchor & SBT | Register the PQ public-key hash in `PQShieldRegistry` on mainnet (the registry itself calls the precompile to verify your PQ signature before accepting it), anchor signed policies, and receive the soulbound **PQ Pioneer SBT**. |

## Live contracts (X Layer mainnet)

| Contract | Address |
|---|---|
| PQShieldRegistry | [`0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD`](https://www.oklink.com/x-layer/address/0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD) |
| PQShieldSBT (deployed by the Registry constructor) | [`0x2018Bba90213522554D62F01f91581726De9A8CE`](https://www.oklink.com/x-layer/address/0x2018Bba90213522554D62F01f91581726De9A8CE) |

Deployment transaction:
[`0x3c34adae…bccf8e565`](https://www.oklink.com/x-layer/tx/0x3c34adaefcf97577efd74ada5f15440f3b1f6c6d82903332d956908bccf8e565)
(block 79,867,790; total cost of deploy + first registration + first policy
anchor was 0.0000426 OKB). Full deployment record: [docs/DEPLOY-RECEIPT.md](docs/DEPLOY-RECEIPT.md).

The Registry stores only `keccak256(publicKey)` — the 1,952-byte public key
and 3,309-byte signature travel as calldata on each call and are re-hashed
and verified on-chain, so registration and anchoring stay cheap
(≈ 291k / 238k gas). See [contracts/README.md](contracts/README.md) for the
full interface, anti-replay design and test evidence.

## Reproduce the mainnet ML-DSA verification

X Layer's ML-DSA-65 verifier precompile lives at
`0x786c617965720000000000000000000000000100` (mainnet 196 and testnet 1952).

1. Generate a key pair and sign a message with `@noble/post-quantum` 0.6.1
   (`ml_dsa65.keygen()`, `ml_dsa65.sign()`) — see
   [spike/prototype.mjs](spike/prototype.mjs), whose output is archived in
   `spike/run-output.txt`.
2. Concatenate `publicKey (1952 B) ‖ signature (3309 B) ‖ message`.
3. `eth_call` that payload to the precompile address on
   `https://rpc.xlayer.tech`. The returned 32-byte word ends in `01` for a
   valid signature, `00` otherwise. Tamper one signature byte and repeat —
   the result flips to `00`.
4. Or skip the manual steps: open the live demo, do Steps 02–04, and watch
   both verdicts come back from mainnet in your browser.

Feasibility evidence and the full spike (including where official SDK docs
lag behind the mainnet hard fork) are in
[docs/SPIKE-REPORT.md](docs/SPIKE-REPORT.md). Contract behaviour was
additionally proven against the *real* precompile before deployment using
`eth_call` state overrides — see `contracts/test-output/`.

## Run it locally

```bash
# Frontend (the demo is a static Vite app)
cd app && npm install && npm run dev     # http://127.0.0.1:5173/
npm run build                            # static build in app/dist/

# Contracts
cd contracts && npm install
npx hardhat compile && npx hardhat test  # local logic tests (mock verifier)
node scripts/mainnet-simulation.mjs      # real-precompile simulation, read-only

# Spike prototype
cd spike && npm install && node prototype.mjs
```

## Honest boundaries

- **Verification is contract-level.** PQ Shield verifies ML-DSA-65
  signatures in contracts and in `eth_call`. Your EVM account itself still
  signs transactions with classical ECDSA — X Layer accounts are not
  post-quantum yet, and nothing in this repo claims your wallet is
  "quantum-safe".
- **QES is a heuristic, not an audit.** The Quantum Exposure Score follows
  the draft rules in [docs/PRODUCT.md](docs/PRODUCT.md) over public data;
  unmeasurable signals are reported as unknown and left out of the score.
- **Policies are declarations, not enforcement.** A signed policy is
  tamper-evident evidence of the owner's stated rules; v1 does not freeze
  or block transactions.
- **Demo keys are demo keys.** The in-browser PQ key lives only in tab
  memory by design; losing it breaks signature continuity (it never puts
  assets at risk, because the PQ key controls nothing on its own).
- **Not audited.** The contracts are hackathon software; the underlying
  chain-side ML-DSA implementation is pre-audit per the official SDK docs.

## Repository layout

```
app/        Static frontend (the live demo) + self-tests
contracts/  PQShieldRegistry + PQShieldSBT (Hardhat, solc 0.8.24)
spike/      Feasibility prototype that proved mainnet verification
docs/       Spike report, product spec (QES rules, business model),
            deployment receipt
```

Team: built by Junjie Wang (@wangjunjieGG) with AI-assisted development.
License: MIT (hackathon submission; reuse welcome).
