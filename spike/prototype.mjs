// PQ Shield spike prototype — ML-DSA-65 keygen -> sign vault policy -> verify -> pubkey hash
// + read-only eth_call probes of the X Layer PQ verifier precompiles (mainnet 196 / testnet 1952).
// No transactions are broadcast; no wallet keys are touched. The ML-DSA seed here is a throwaway demo seed.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { writeFileSync } from 'node:fs';

const ML_DSA_PRECOMPILE = '0x786c617965720000000000000000000000000100';
const SLH_DSA_PRECOMPILE = '0x786c617965720000000000000000000000000101';
const RPCS = {
  mainnet: 'https://rpc.xlayer.tech',       // chainId 196
  testnet: 'https://testrpc.xlayer.tech/terigon', // chainId 1952 (per OKX Onchain OS docs)
};

// Deterministic demo seed (32 bytes) — NOT a real wallet seed, only for reproducible spike output.
const seed = keccak_256(new TextEncoder().encode('PQSHIELD-SPIKE-DEMO-SEED-DO-NOT-USE'));
const { publicKey, secretKey } = ml_dsa65.keygen(seed);

const policy = 'PQShield Vault Policy v1 | owner=demo | dailyLimit=100 USDT | requirePQSig=true | created=2026-12-30';
const msg = new TextEncoder().encode(policy);
const sig = ml_dsa65.sign(msg, secretKey);
const okLocal = ml_dsa65.verify(sig, msg, publicKey);
const badSig = Uint8Array.from(sig); badSig[10] ^= 0xff;
const okBad = ml_dsa65.verify(badSig, msg, publicKey);
const pubKeyHash = '0x' + bytesToHex(keccak_256(publicKey)); // anchor value for the on-chain Registry

// Precompile calldata for ML-DSA-65: pk(1952) || sig(3309) || msg  (no selector, no length prefixes)
const calldata = new Uint8Array(publicKey.length + sig.length + msg.length);
calldata.set(publicKey, 0); calldata.set(sig, publicKey.length); calldata.set(msg, publicKey.length + sig.length);

async function rpc(url, method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  return j.result ?? ('ERROR:' + JSON.stringify(j.error ?? j));
}

const out = {
  library: '@noble/post-quantum (version read from node_modules/package.json = 0.6.1)',
  scheme: 'ML-DSA-65 (FIPS 204)',
  policyMessage: policy,
  publicKeyBytes: publicKey.length, secretKeyBytes: secretKey.length, signatureBytes: sig.length,
  localVerifyValid: okLocal, localVerifyTampered: okBad,
  pubKeyHashKeccak256: pubKeyHash,
  precompileCalldataBytes: calldata.length,
  probes: {},
};
for (const [name, url] of Object.entries(RPCS)) {
  const p = { rpc: url };
  try {
    p.chainId = await rpc(url, 'eth_chainId', []);
    p.blockNumber = await rpc(url, 'eth_blockNumber', []);
    p.getCodeMlDsa = await rpc(url, 'eth_getCode', [ML_DSA_PRECOMPILE, 'latest']);
    p.getCodeSlhDsa = await rpc(url, 'eth_getCode', [SLH_DSA_PRECOMPILE, 'latest']);
    p.callValidSig = await rpc(url, 'eth_call', [{ to: ML_DSA_PRECOMPILE, data: '0x' + bytesToHex(calldata) }, 'latest']);
    p.callTamperedSig = await rpc(url, 'eth_call', [{ to: ML_DSA_PRECOMPILE, data: '0x' + bytesToHex((() => { const c = Uint8Array.from(calldata); c[2000] ^= 0xff; return c; })()) }, 'latest']);
  } catch (e) { p.error = String(e); }
  out.probes[name] = p;
}
console.log(JSON.stringify(out, null, 2));
writeFileSync(new URL('./run-output.json', import.meta.url), JSON.stringify(out, null, 2));
