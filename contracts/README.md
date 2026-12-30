# PQ Shield — Contracts

Post-quantum vault registry + soulbound credential for the X Layer ×
Pump.fun Post-Quantum Ecosystem Hackathon. Verification of ML-DSA-65
(FIPS 204) signatures happens **on-chain on X Layer mainnet** through the
ML-DSA-65 verifier precompile — contract-level post-quantum verification.
User EVM accounts still sign transactions with ECDSA; nothing here changes
account-level cryptography, and no copy in this repo claims otherwise.

Status: **deployed on X Layer mainnet** on 2026-12-30.
`PQShieldRegistry` = `0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD`
(deploy tx `0x3c34adaefcf97577efd74ada5f15440f3b1f6c6d82903332d956908bccf8e565`,
block 79,867,790); its constructor deployed `PQShieldSBT` =
`0x2018Bba90213522554D62F01f91581726De9A8CE`. The first registration and
policy anchor are on-chain as well — full record in
[../docs/DEPLOY-RECEIPT.md](../docs/DEPLOY-RECEIPT.md). Everything below
describes how the contracts were verified before and during deployment.

## Contracts

| File | Contract | Purpose |
|---|---|---|
| `contracts/PQShieldRegistry.sol` | `PQShieldRegistry` | Register PQ public keys (hash only), anchor PQ-signed vault policies, expose PQ verification to other contracts |
| `contracts/PQShieldSBT.sol` | `PQShieldSBT` | Soulbound ERC-721-subset credential, one per address, minted by the Registry at registration |
| `contracts/mocks/MockMLDSAVerifier.sol` | — | **Test only, never deploy.** Etched at the precompile address in local tests |

### PQShieldRegistry interface

```solidity
// The 32-byte message a user signs with their ML-DSA-65 secret key to
// register `owner`: keccak256(abi.encodePacked("PQShieldRegisterV1:", owner))
function registerDigest(address owner) pure returns (bytes32)

// Register caller's ML-DSA-65 key. pqSig must sign registerDigest(msg.sender).
// Stores keccak256(pqPubKey) only; mints the SBT. One registration per
// address; reverts AlreadyRegistered / InvalidPQSignature / bad lengths.
function registerVault(bytes pqPubKey /*1952*/, bytes pqSig /*3309*/) external

// Anchor a vault policy. policyHash (keccak256 of the canonical policy
// document) is itself the 32-byte message that must be PQ-signed.
// owner must == msg.sender (no relayers in v1); the supplied key must hash
// to the registered key; the same policyHash cannot be anchored twice.
function anchorPolicy(address owner, bytes32 policyHash, bytes pqPubKey, bytes pqSig) external

// Raw precompile verification. Fail-closed: any malformed input, failed
// staticcall, or result != 1 returns false (including on EVMs where the
// precompile does not exist).
function verifyPQ(bytes pqPubKey, bytes pqSig, bytes32 digest) view returns (bool)

// verifyPQ + registered-key binding for `owner` (for B-side dApp checks).
function verifyBound(address owner, bytes pqPubKey, bytes pqSig, bytes32 digest) view returns (bool)

function getVault(address owner) view returns (bytes32 pqPubKeyHash, bytes32 lastPolicyHash, uint256 anchorCount, uint256 registeredBlock)
function sbt() view returns (PQShieldSBT)   // deployed by the constructor
```

Events: `VaultRegistered(owner, pqPubKeyHash, tokenId)`,
`PolicyAnchored(owner, policyHash, anchorIndex)`.

Precompile (X Layer mainnet chainId 196 / testnet 1952):
`0x786C617965720000000000000000000000000100`, input
`pk(1952) ‖ sig(3309) ‖ msg`, output 32-byte word (1 = valid). The signed
messages in this design are always 32-byte digests, keeping the precompile
charge at its documented minimum `9000 + 6·ceil(32/32) = 9006` gas. The
official formula is marked "not final", so the contract never hard-codes a
gas stipend — `staticcall` forwards all remaining gas and fails closed.

### Why only the key hash is stored

A 1952-byte public key persisted on-chain would occupy ~61 fresh storage
slots (~1.22M gas at 20,000 gas/slot) and bloat every read. Instead the
Registry stores `keccak256(pk)` (1 slot). The full key and signature travel
as calldata on each call; every call re-hashes the supplied key and
compares it with the registered hash before verifying, so the binding is
exactly as strong while register/anchor stay cheap. The full public key is
recoverable off-chain from the user's own registration calldata / verify
page (PRODUCT.md Step 4–5), which is where the reproducibility flow reads
it — the chain keeps the tamper-proof fingerprint.

### Anti-impersonation / replay protections

- Registration digest names the exact EVM address (`...RegisterV1:` +
  sender): a PQ signature made for address A cannot register address B,
  and registering someone else's public key under your address requires
  their PQ secret key.
- `anchorPolicy`: `owner == msg.sender`; key-hash binding checked before
  verification; duplicate `policyHash` per owner reverts
  (`PolicyAlreadyAnchored`), so a captured (policyHash, sig) pair cannot
  be replayed for extra anchors.
- v1 limits (documented, deliberate): no key rotation (a registered key
  hash is immutable; rotation = new address until a v2 rotation flow),
  no relayers, no admin/owner powers in either contract, no upgradeability.

### PQShieldSBT interface

ERC-721 subset (`name` "PQ Shield Pioneer", `symbol` "PQSBT"):
`balanceOf`, `ownerOf`, `tokenURI`, `tokenIdOf`, `totalMinted`,
`supportsInterface(0x80ac58cd / 0x01ffc9a7)`. All transfer/approval entry
points revert `Soulbound()`. `mintShield(owner, pqPubKeyHash)` is callable
only by the Registry, once per address.

`tokenURI` is fully on-chain JSON (base64 data URI) with attributes:
`PQ PubKey Hash`; `Anchor Count` and `Migration Stage` (1 = registered,
2 = ≥1 policy anchored) **read live from the Registry** so the credential
tracks progress without re-minting; `QES Score` =
`"Pending - computed off-chain"` — a deliberate placeholder: the Quantum
Exposure Score is an off-chain heuristic (PRODUCT.md §5) and v1 does not
fake an on-chain score.

## Deployment parameters

- Network: X Layer mainnet, chainId **196**, RPC `https://rpc.xlayer.tech`
- Compiler: solc **0.8.24**, optimizer 200 runs, `viaIR: true`
  (see `hardhat.config.cjs`)
- Constructor arguments: **none.** Deploy `PQShieldRegistry`; its
  constructor deploys `PQShieldSBT` with the registry address, so the
  mint permission is bound atomically. Read the SBT address from
  `registry.sbt()` after deployment.
- Runtime sizes (locally measured): Registry 2,756 B, SBT 4,071 B.

## Gas (all figures tool-measured, none hand-computed)

Measured 2026-12-30 ~21:2x CST, mainnet block ≈ 79,867,553,
`eth_gasPrice` = 20,000,001 wei at measurement time.

| Operation | Gas | Source |
|---|---|---|
| Deploy Registry (+ SBT in constructor) | **1,624,159** | `eth_estimateGas` against live mainnet RPC for the creation bytecode |
| Deploy (cross-check) | 1,610,212 | Local Hardhat deployment receipt `gasUsed` (`scripts/measure-deploy.cjs`) |
| `registerVault` | **290,559** | `eth_estimateGas` with state overrides against live mainnet RPC — real precompile executes (see below) |
| `anchorPolicy` | **237,911** | Same method |
| `registerVault` (local, mock verifier) | 241,543 | Hardhat test receipt — logic cost only; mock is cheaper/different than the real precompile |
| `anchorPolicy` (local, mock verifier) | 144,673 | Same caveat |

At the measured gas price these are ≈ 0.0000325 / 0.0000058 / 0.0000048
OKB for deploy / register / anchor respectively (product of gas ×
20,000,001 wei, computed by script) — i.e. user-facing cost is far below
$0.01 per action at any plausible OKB price. The dominant cost inside
register/anchor is the ~5.3 KB of pk+sig calldata, not the precompile
(9,006).

## Testing

### 1. Local logic tests (mock verifier)

`npx hardhat test` — 7/7 passing (archived: `test-output/local-tests.log`).
A plain local EVM has no X Layer precompile, so `MockMLDSAVerifier` is
etched at the precompile address (`hardhat_setCode`); its "valid" is a
marker byte, so these tests validate control flow only: length checks,
sender/key binding, replay guards, double-registration, SBT soulbound +
registry-only mint, live metadata updates, and fail-closed `verifyPQ`
when the precompile address holds no code.

### 2. Mainnet simulation (real precompile, no deployment)

`node scripts/mainnet-simulation.mjs` — archived output:
`test-output/mainnet-simulation.json` / `mainnet-simulation-run.log`.

Method: `eth_call` **state overrides** on the public mainnet RPC inject
the compiled Registry/SBT runtime bytecode at scratch addresses
(`0x1111…` / `0x2222…`) with their linking storage slots pre-set, then
execute the real functions. The contracts' `staticcall` reaches the
genuine mainnet precompile; signatures are produced locally by
`@noble/post-quantum` 0.6.1 (the version byte-proven compatible in the
spike). All state is discarded after each call — zero broadcasts.

Results (block 79,867,553):

| Case | Expected | Actual |
|---|---|---|
| `registerVault` valid ML-DSA-65 sig | success | ✅ success |
| `registerVault` tampered sig | revert | ✅ `InvalidPQSignature()` |
| `anchorPolicy` valid sig over policyHash | success | ✅ success |
| `anchorPolicy` tampered sig | revert | ✅ `InvalidPQSignature()` |
| `anchorPolicy` attacker's own valid key+sig, not the registered key | revert | ✅ `PubKeyMismatch()` |
| `verifyPQ` valid / tampered (view) | 1 / 0 | ✅ 1 / ✅ 0 |

Why not a fork test: Hardhat/Foundry forks execute on a vanilla local
EVM, which does **not** implement X Layer's custom precompiles — calls
there would hit an empty account and prove nothing about the real
verification path. The state-override `eth_call` runs inside the actual
mainnet client (xlayer-reth), precompile included, which is strictly
stronger evidence for the verify path. Fork/local remains in use for
control-flow tests (above).

Reproduce:
```bash
npm install
npx hardhat compile
npx hardhat test
node scripts/mainnet-simulation.mjs
```

Toolchain used here: Hardhat 2.30.0, hardhat-ethers 3.1.4, ethers 6.18.0,
@noble/post-quantum 0.6.1, @noble/hashes 2.5.1, Node 24.

## Known limitations / leftovers

- Gas figures for register/anchor are node **estimates** from simulation,
  not receipts of real transactions; the first real deployment should
  re-check them against actual receipts (expected within a few %).
- Precompile gas schedule is officially "not final"; if X Layer reprices
  it, register/anchor costs move with it (the contract logic is unaffected).
- The underlying chain-side ML-DSA implementation is pre-audit per the
  official SDK README (see SPIKE-REPORT.md §6) — do not market these
  contracts as audited.
- SBT metadata `Anchor Count` makes `tokenURI` call the Registry; if the
  SBT were ever paired with a different registry the count would follow
  that registry. In this deployment the pairing is fixed at construction.
- No key rotation, no policy revocation, no multi-policy templates on
  chain in v1 (policy content lives in the hashed off-chain document).
