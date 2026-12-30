// PQ Shield Step-5 self-test — read-only (eth_call) paths only.
// No wallet, no broadcast, no keys of any real account.
// Proves: (1) the deployed Registry/SBT read path returns the known mainnet
// state for the demo address; (2) the register/anchor PQ signing conventions
// (signatures over 32-byte digests) are accepted by the live mainnet
// ML-DSA-65 precompile; (3) the calldata builders produce well-formed ABI.
import { writeFileSync } from 'node:fs';
import { hexToBytes } from '@noble/hashes/utils.js';
import {
  EXAMPLE_POLICY, generateVaultKeys, verifyOnMainnet,
  fetchVaultState, fetchRegisterDigest, signDigest, policyHashOf,
  buildRegisterCalldata, buildAnchorCalldata, REGISTRY_ADDRESS, SBT_ADDRESS,
} from './src/core.js';

const DEMO_ADDRESS = '0xec791567fede6feed862b788e207c52df3b7c96c';
const log = [];
const step = (name, data) => { log.push({ name, data }); console.log(`\n=== ${name} ===`); console.log(JSON.stringify(data, null, 2)); };

// 1 · read-only Step-5 lookup for the already-registered demo address
const vault = await fetchVaultState(DEMO_ADDRESS);
step('5-vault-state', vault);

// 2 · registration convention: sign registerDigest(fresh address) with a
// throwaway PQ key; the mainnet precompile must accept it over the digest.
const keys = generateVaultKeys();
const digest = await fetchRegisterDigest(DEMO_ADDRESS);
const regSig = signDigest(digest, keys.secretKey);
const regCheck = await verifyOnMainnet(keys.publicKey, regSig, hexToBytes(digest.replace(/^0x/, '')));
step('5-register-digest-precompile', { digest, valid: regCheck.valid });

// 3 · anchor convention: sign policyHash (keccak256 of the policy text);
// the precompile must accept it over the 32-byte hash.
const ph = policyHashOf(EXAMPLE_POLICY);
const anchorSig = signDigest(ph, keys.secretKey);
const anchorCheck = await verifyOnMainnet(keys.publicKey, anchorSig, hexToBytes(ph.replace(/^0x/, '')));
step('5-anchor-policyhash-precompile', { policyHash: ph, valid: anchorCheck.valid });

// 4 · calldata structure (ABI lengths: register 4+64+1984+3360, anchor 4+128+1984+3360)
const regData = buildRegisterCalldata(keys.publicKey, regSig);
const anchorData = buildAnchorCalldata(DEMO_ADDRESS, ph, keys.publicKey, anchorSig);
const regBytes = (regData.length - 2) / 2, anchorBytes = (anchorData.length - 2) / 2;
step('5-calldata', {
  registry: REGISTRY_ADDRESS, sbt: SBT_ADDRESS,
  registerSelector: regData.slice(0, 10), registerBytes: regBytes,
  anchorSelector: anchorData.slice(0, 10), anchorBytes,
});

const verdict = {
  registered: vault.registered === true,
  anchorCountIs1: vault.anchorCount === 1,
  sbtBalanceIs1: vault.sbtBalance === 1,
  sbtAddressMatches: vault.sbtAddressMatches === true,
  registerDigestAcceptedByPrecompile: regCheck.valid === true,
  anchorDigestAcceptedByPrecompile: anchorCheck.valid === true,
  calldataWellFormed: regBytes === 5412 && anchorBytes === 5476
    && regData.startsWith('0x27db4d2d') && anchorData.startsWith('0x6b01fb02'),
};
verdict.pass = Object.values(verdict).every(Boolean);
step('verdict', verdict);
writeFileSync(new URL('./selftest-anchor-output.json', import.meta.url), JSON.stringify({ log, verdict }, null, 2));
if (!verdict.pass) { console.error('ANCHOR SELFTEST FAILED'); process.exit(1); }
console.log('\nANCHOR SELFTEST PASSED');
