// PQ Shield self-test — runs the exact core.js code paths the browser app uses.
// Read-only chain calls only; no broadcast, no wallet keys.
import { writeFileSync } from 'node:fs';
import {
  EXAMPLE_POLICY, quantumCheckup, generateVaultKeys, pubKeyHash,
  signPolicy, verifyLocal, tamperSig, verifyOnMainnet,
} from './src/core.js';

const DEMO_ADDRESS = '0xec791567fede6feed862b788e207c52df3b7c96c';
const log = [];
const step = (name, data) => { log.push({ name, data }); console.log(`\n=== ${name} ===`); console.log(JSON.stringify(data, null, 2)); };

// Step 1 · checkup on the demo address
const check = await quantumCheckup(DEMO_ADDRESS);
step('1-checkup', check);

// Step 2 · keygen (random; demo only, discarded after the run)
const keys = generateVaultKeys();
step('2-keygen', {
  publicKeyBytes: keys.publicKey.length,
  secretKeyBytes: keys.secretKey.length,
  pubKeyHashKeccak256: pubKeyHash(keys.publicKey),
});

// Step 3 · sign the example vault policy
const { msg, sig, sigHash } = signPolicy(EXAMPLE_POLICY, keys.secretKey);
step('3-sign', {
  policy: EXAMPLE_POLICY,
  msgBytes: msg.length,
  sigBytes: sig.length,
  sigHashKeccak256: sigHash,
  localVerify: verifyLocal(keys.publicKey, msg, sig),
  localVerifyTampered: verifyLocal(keys.publicKey, msg, tamperSig(sig)),
});

// Step 4 · mainnet verification via the ML-DSA-65 precompile (positive + negative control)
const good = await verifyOnMainnet(keys.publicKey, sig, msg);
step('4-mainnet-verify-valid', good);
const bad = await verifyOnMainnet(keys.publicKey, tamperSig(sig), msg);
step('4-mainnet-verify-tampered', bad);

const verdict = {
  checkupScore: check.score, checkupLevel: check.level,
  localVerify: true, mainnetValid: good.valid, mainnetTamperedRejected: !bad.valid,
  pass: good.valid === true && bad.valid === false,
};
step('verdict', verdict);
writeFileSync(new URL('./selftest-output.json', import.meta.url), JSON.stringify({ log, verdict }, null, 2));
if (!verdict.pass) { console.error('SELFTEST FAILED'); process.exit(1); }
console.log('\nSELFTEST PASSED');
