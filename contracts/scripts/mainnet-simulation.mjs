// Mainnet simulation of PQShieldRegistry against the REAL X Layer ML-DSA-65
// precompile — without deploying or broadcasting anything.
//
// How: eth_call supports per-call state overrides on the public RPC
// (https://rpc.xlayer.tech). We inject the compiled runtime bytecode of
// PQShieldRegistry and PQShieldSBT at scratch addresses, wire their storage
// slots to each other, and then execute registerVault / anchorPolicy inside
// eth_call. The contracts' staticcall reaches the genuine mainnet
// precompile, so the ML-DSA-65 verification path is exercised end-to-end
// with real signatures produced locally by @noble/post-quantum 0.6.1.
// All state changes are discarded when the call returns; nothing is sent.
//
// Storage layout relied upon (documented in the contracts):
//   Registry slot 0 = sbt address; slot 1 = pqPubKeyHashOf mapping.
//   SBT      slot 0 = registry address.
import { ethers } from "ethers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const RPC = "https://rpc.xlayer.tech";
const provider = new ethers.JsonRpcProvider(RPC);

const REG = "0x" + "11".repeat(20);
const SBT = "0x" + "22".repeat(20);
const OWNER = "0x" + "33".repeat(20);

const regArtifact = JSON.parse(readFileSync(new URL("../artifacts/contracts/PQShieldRegistry.sol/PQShieldRegistry.json", import.meta.url)));
const sbtArtifact = JSON.parse(readFileSync(new URL("../artifacts/contracts/PQShieldSBT.sol/PQShieldSBT.json", import.meta.url)));
const iface = new ethers.Interface(regArtifact.abi);

const pad32 = (addr) => "0x" + "0".repeat(24) + addr.slice(2).toLowerCase();
const slot0 = "0x" + "0".repeat(64);

function baseOverrides() {
  return {
    [REG]: { code: regArtifact.deployedBytecode, stateDiff: { [slot0]: pad32(SBT) } },
    [SBT]: { code: sbtArtifact.deployedBytecode, stateDiff: { [slot0]: pad32(REG) } },
  };
}
function registeredOverrides(pkHashHex) {
  const o = baseOverrides();
  const mapSlot = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [OWNER, 1])
  );
  o[REG].stateDiff[mapSlot] = pkHashHex;
  return o;
}

async function callRaw(to, data, overrides) {
  return provider.send("eth_call", [{ from: OWNER, to, data }, "latest", overrides]);
}
async function estimateRaw(to, data, overrides) {
  return provider.send("eth_estimateGas", [{ from: OWNER, to, data }, "latest", overrides]);
}

function errSelector(name) {
  return ethers.id(name).slice(0, 10);
}
function classify(error) {
  // Match ONLY the revert data's leading 4-byte selector. (Substring search
  // over the whole error object false-positives: the 5 KB calldata hex in
  // the error can contain a selector's bytes by chance — that actually
  // happened in an early run of this script.)
  const data = error?.data || error?.info?.error?.data || "";
  for (const name of ["InvalidPQSignature()", "PubKeyMismatch()", "AlreadyRegistered()", "NotRegistered()", "PolicyAlreadyAnchored()", "OwnerMustBeSender()", "ZeroPolicyHash()"]) {
    if (typeof data === "string" && data.startsWith(errSelector(name))) return "revert:" + name;
  }
  return "error(data=" + String(data).slice(0, 60) + "):" + JSON.stringify(error).slice(0, 200);
}

const results = { rpc: RPC, registrySimAddr: REG, sbtSimAddr: SBT, ownerSimAddr: OWNER, tests: {} };
results.chainId = Number(await provider.send("eth_chainId", []));
results.blockNumber = Number(await provider.send("eth_blockNumber", []));

// --- keys & signatures (throwaway demo seed, same style as the spike) ---
const seed = keccak_256(new TextEncoder().encode("PQSHIELD-CONTRACT-SIM-SEED-DO-NOT-USE"));
const { publicKey, secretKey } = ml_dsa65.keygen(seed);
const pkHash = "0x" + Buffer.from(keccak_256(publicKey)).toString("hex");
results.pkBytes = publicKey.length;
results.pkHash = pkHash;

const registerDigest = ethers.solidityPackedKeccak256(["string", "address"], ["PQShieldRegisterV1:", OWNER]);
const regSig = ml_dsa65.sign(ethers.getBytes(registerDigest), secretKey);
const regSigBad = Uint8Array.from(regSig); regSigBad[100] ^= 0xff;

const policyHash = ethers.keccak256(ethers.toUtf8Bytes("PQShield Vault Policy v1 | dailyLimit=100 USDT | requirePQSig=true"));
const polSig = ml_dsa65.sign(ethers.getBytes(policyHash), secretKey);
const polSigBad = Uint8Array.from(polSig); polSigBad[2000] ^= 0xff;
results.policyHash = policyHash;

// --- 1. registerVault, valid signature -> expect success ---
{
  const data = iface.encodeFunctionData("registerVault", [publicKey, regSig]);
  try {
    const r = await callRaw(REG, data, baseOverrides());
    results.tests.register_valid = { outcome: "success", result: r };
  } catch (e) {
    results.tests.register_valid = { outcome: classify(e), raw: JSON.stringify(e).slice(0, 500) };
  }
  try {
    const g = await estimateRaw(REG, data, baseOverrides());
    results.tests.register_valid.gasEstimate = Number(g);
  } catch (e) {
    results.tests.register_valid.gasEstimate = "unavailable: " + JSON.stringify(e).slice(0, 200);
  }
}
// --- 2. registerVault, tampered signature -> expect InvalidPQSignature ---
{
  const data = iface.encodeFunctionData("registerVault", [publicKey, regSigBad]);
  try {
    const r = await callRaw(REG, data, baseOverrides());
    results.tests.register_tampered = { outcome: "UNEXPECTED success", result: r };
  } catch (e) {
    results.tests.register_tampered = { outcome: classify(e) };
  }
}
// --- 3. anchorPolicy, valid signature (state pre-seeded as registered) ---
{
  const data = iface.encodeFunctionData("anchorPolicy", [OWNER, policyHash, publicKey, polSig]);
  try {
    const r = await callRaw(REG, data, registeredOverrides(pkHash));
    results.tests.anchor_valid = { outcome: "success", result: r };
  } catch (e) {
    results.tests.anchor_valid = { outcome: classify(e), raw: JSON.stringify(e).slice(0, 500) };
  }
  try {
    const g = await estimateRaw(REG, data, registeredOverrides(pkHash));
    results.tests.anchor_valid.gasEstimate = Number(g);
  } catch (e) {
    results.tests.anchor_valid.gasEstimate = "unavailable: " + JSON.stringify(e).slice(0, 200);
  }
}
// --- 4. anchorPolicy, tampered signature -> expect InvalidPQSignature ---
{
  const data = iface.encodeFunctionData("anchorPolicy", [OWNER, policyHash, publicKey, polSigBad]);
  try {
    const r = await callRaw(REG, data, registeredOverrides(pkHash));
    results.tests.anchor_tampered = { outcome: "UNEXPECTED success", result: r };
  } catch (e) {
    results.tests.anchor_tampered = { outcome: classify(e) };
  }
}
// --- 5. anchorPolicy, attacker's own valid key+sig but not the registered key -> PubKeyMismatch ---
{
  const seed2 = keccak_256(new TextEncoder().encode("PQSHIELD-ATTACKER-SEED"));
  const k2 = ml_dsa65.keygen(seed2);
  const sig2 = ml_dsa65.sign(ethers.getBytes(policyHash), k2.secretKey);
  const data = iface.encodeFunctionData("anchorPolicy", [OWNER, policyHash, k2.publicKey, sig2]);
  try {
    const r = await callRaw(REG, data, registeredOverrides(pkHash));
    results.tests.anchor_wrong_key = { outcome: "UNEXPECTED success", result: r };
  } catch (e) {
    results.tests.anchor_wrong_key = { outcome: classify(e) };
  }
}
// --- 6. verifyPQ view against the real precompile, via the contract ---
{
  const data = iface.encodeFunctionData("verifyPQ", [publicKey, polSig, policyHash]);
  try {
    const r = await callRaw(REG, data, baseOverrides());
    results.tests.verifyPQ_valid = { outcome: "returned", value: r };
  } catch (e) {
    results.tests.verifyPQ_valid = { outcome: classify(e) };
  }
  const dataBad = iface.encodeFunctionData("verifyPQ", [publicKey, polSigBad, policyHash]);
  try {
    const r = await callRaw(REG, dataBad, baseOverrides());
    results.tests.verifyPQ_tampered = { outcome: "returned", value: r };
  } catch (e) {
    results.tests.verifyPQ_tampered = { outcome: classify(e) };
  }
}

mkdirSync(new URL("../test-output/", import.meta.url), { recursive: true });
writeFileSync(new URL("../test-output/mainnet-simulation.json", import.meta.url), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
