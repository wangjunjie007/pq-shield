// PQ Shield core logic — shared by the browser app and the Node self-test.
// Read-only chain access only. No transactions are ever broadcast from here.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export const XLAYER_RPC = 'https://rpc.xlayer.tech';
export const XLAYER_CHAIN_ID = 196;
export const ETH_RPC = 'https://ethereum-rpc.publicnode.com';
export const ML_DSA_PRECOMPILE = '0x786c617965720000000000000000000000000100';

export const EXAMPLE_POLICY = [
  'PQ Shield Vault Policy v1',
  'Daily transfer limit: 1,000 USDT equivalent',
  'Whitelist-only withdrawals: cold wallet + exchange deposit address on file',
  'New payee rule: PQ-signed registration + 24h cooling period before first transfer',
  'Recovery: if the classical key is suspected compromised, the PQ signature on this policy is the authoritative ownership statement',
].join('\n');

let rpcId = 0;
export async function rpc(url, method, params) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message || JSON.stringify(j.error)}`);
  return j.result;
}

export function isAddress(a) {
  return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
}

function weiToOkb(hex) {
  return Number(BigInt(hex)) / 1e18;
}

// OKB/USD reference price from OKX public market API (no key). Returns null when unavailable.
export async function fetchOkbPrice() {
  try {
    const r = await fetch('https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT');
    const j = await r.json();
    const last = j?.data?.[0]?.last;
    return last ? Number(last) : null;
  } catch {
    return null;
  }
}

// QES — Quantum Exposure Score (draft rules from PRODUCT.md §5).
// Every signal is either scored from public on-chain data or reported as "unknown".
// Unknown signals contribute 0 points and are listed explicitly — never guessed.
export async function quantumCheckup(address) {
  const [xlBal, xlNonce, xlCode, okbPrice] = await Promise.all([
    rpc(XLAYER_RPC, 'eth_getBalance', [address, 'latest']),
    rpc(XLAYER_RPC, 'eth_getTransactionCount', [address, 'latest']),
    rpc(XLAYER_RPC, 'eth_getCode', [address, 'latest']),
    fetchOkbPrice(),
  ]);
  const okb = weiToOkb(xlBal);
  const nonce = parseInt(xlNonce, 16);
  const isContract = xlCode && xlCode !== '0x';

  // Cross-chain reuse probe: same address activity on Ethereum mainnet (read-only).
  let eth = null;
  try {
    const [eBal, eNonce] = await Promise.all([
      rpc(ETH_RPC, 'eth_getBalance', [address, 'latest']),
      rpc(ETH_RPC, 'eth_getTransactionCount', [address, 'latest']),
    ]);
    eth = { balanceEth: Number(BigInt(eBal)) / 1e18, nonce: parseInt(eNonce, 16) };
  } catch {
    eth = null;
  }

  const items = [];
  let score = 0;
  const add = (id, points, status, detail) => {
    items.push({ id, points, status, detail });
    if (status === 'scored') score += points;
  };

  // #1 Public key exposed: any outgoing tx means the public key is recoverable from a signature.
  if (nonce > 0) add('pubkey-exposed', 25, 'scored', `X Layer outgoing transactions: ${nonce}. The public key is recoverable from past signatures.`);
  else add('pubkey-exposed', 0, 'scored', 'No outgoing transactions on X Layer. Public key not exposed on this chain.');

  // #2 Dormant assets: needs last-activity time, which plain RPC cannot provide -> unknown unless empty.
  if (okb === 0) add('dormant-assets', 0, 'scored', 'Zero OKB balance on X Layer — no dormant native assets here.');
  else add('dormant-assets', 0, 'unknown', 'Balance present, but last-activity time needs an indexer; plain RPC cannot date dormancy. Not scored.');

  // #3 Value at risk: OKB balance x reference price (only the natively priced part is scored).
  if (okbPrice) {
    const usd = okb * okbPrice;
    if (usd >= 100000) add('value-at-risk', 20, 'scored', `OKB balance $${usd.toFixed(2)} (OKB $${okbPrice}). Above the $100k tier. Token holdings not included.`);
    else if (usd >= 10000) add('value-at-risk', 15, 'scored', `OKB balance $${usd.toFixed(2)} (OKB $${okbPrice}). Above the $10k tier. Token holdings not included.`);
    else add('value-at-risk', 0, 'scored', `OKB balance $${usd.toFixed(2)} (OKB $${okbPrice}). Below the $10k tier. Token holdings not included.`);
  } else {
    add('value-at-risk', 0, 'unknown', 'OKB price source unavailable this run. Not scored.');
  }

  // #4 Classical approval surface: needs a token/allowance indexer -> unknown in this build.
  add('approval-surface', 0, 'unknown', 'Allowance scan needs a token indexer; not available in this build. Not scored.');

  // #5 Cross-chain reuse: chains with observed activity among the probed set {X Layer, Ethereum}.
  if (eth) {
    const activeChains = (nonce > 0 || okb > 0 ? 1 : 0) + (eth.nonce > 0 || eth.balanceEth > 0 ? 1 : 0);
    if (activeChains >= 3) add('cross-chain-reuse', 10, 'scored', `Active on ${activeChains} probed chains.`);
    else add('cross-chain-reuse', 0, 'scored', `Probed 2 chains (X Layer, Ethereum); activity found on ${activeChains}. The +10 rule needs ≥3 active chains; only 2 are probed in this build, so a full assessment is not possible.`);
  } else {
    add('cross-chain-reuse', 0, 'unknown', 'Ethereum mainnet probe failed this run. Not scored.');
  }

  // #6 Contract / smart account without a declared PQ plan (informational, low weight).
  if (isContract) add('contract-account', 5, 'scored', 'Address holds contract code on X Layer. Its upgrade path depends on its own verification logic.');
  else add('contract-account', 0, 'scored', 'Externally owned account (no contract code on X Layer).');

  const level = score >= 75 ? 'Critical' : score >= 50 ? 'High' : score >= 25 ? 'Medium' : 'Low';
  return {
    address,
    chain: 'X Layer mainnet (196)',
    balanceOkb: okb,
    balanceHex: xlBal,
    outgoingTxCount: nonce,
    isContract,
    okbPriceUsd: okbPrice,
    ethereum: eth,
    items,
    score,
    level,
    unknownCount: items.filter((i) => i.status === 'unknown').length,
  };
}

// --- ML-DSA-65 vault identity (keys never leave the device) ---

export function generateVaultKeys(seedBytes) {
  const { publicKey, secretKey } = seedBytes ? ml_dsa65.keygen(seedBytes) : ml_dsa65.keygen();
  return { publicKey, secretKey };
}

export function pubKeyHash(publicKey) {
  return '0x' + bytesToHex(keccak_256(publicKey));
}

export function signPolicy(policyText, secretKey) {
  const msg = new TextEncoder().encode(policyText);
  const sig = ml_dsa65.sign(msg, secretKey);
  return { msg, sig, sigHash: '0x' + bytesToHex(keccak_256(sig)) };
}

export function verifyLocal(publicKey, msg, sig) {
  return ml_dsa65.verify(sig, msg, publicKey);
}

export function tamperSig(sig) {
  const bad = Uint8Array.from(sig);
  bad[100] ^= 0xff;
  return bad;
}

// --- Step 5 · mainnet anchoring (Registry + SBT, deployed on X Layer mainnet) ---
// Read paths use eth_call only. Transaction calldata is *constructed* here but
// never sent from core.js — broadcasting happens exclusively through the
// user's own injected wallet in the browser UI (main.js).

export const REGISTRY_ADDRESS = '0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD';
export const SBT_ADDRESS = '0x2018Bba90213522554D62F01f91581726De9A8CE';
export const OKLINK = 'https://www.oklink.com/xlayer';
export const oklinkAddress = (a) => `${OKLINK}/address/${a}`;
export const oklinkTx = (h) => `${OKLINK}/tx/${h}`;

const selector = (sig) => bytesToHex(keccak_256(new TextEncoder().encode(sig)).slice(0, 4));
const word = (hexNoPrefix) => hexNoPrefix.padStart(64, '0');
const encAddress = (a) => word(a.toLowerCase().replace(/^0x/, ''));
const encBytes32 = (h) => word(h.replace(/^0x/, ''));
const encBytes = (bytes) => {
  const data = bytesToHex(bytes);
  const padded = data.padEnd(Math.ceil(data.length / 64) * 64 || 64, '0');
  return word(bytes.length.toString(16)) + padded;
};
const decodeWords = (hex) => {
  const b = hexToBytes(hex.replace(/^0x/, ''));
  const words = [];
  for (let i = 0; i + 32 <= b.length; i += 32) words.push(b.slice(i, i + 32));
  return words;
};
const wordToBigInt = (w) => BigInt('0x' + bytesToHex(w));

// registerDigest(address) on the Registry: the exact 32-byte message the PQ
// key must sign to register `owner` (keccak256("PQShieldRegisterV1:" || owner)).
export async function fetchRegisterDigest(owner) {
  const data = '0x' + selector('registerDigest(address)') + encAddress(owner);
  const raw = await rpc(XLAYER_RPC, 'eth_call', [{ to: REGISTRY_ADDRESS, data }, 'latest']);
  return raw; // 0x + 64 hex
}

// Sign an arbitrary 32-byte digest with the ML-DSA-65 secret key.
// Used for registerDigest (registration) and policyHash (anchoring) — the
// contract always verifies PQ signatures over 32-byte digests.
export function signDigest(digestHex, secretKey) {
  const digest = hexToBytes(digestHex.replace(/^0x/, ''));
  if (digest.length !== 32) throw new Error('digest must be 32 bytes');
  return ml_dsa65.sign(digest, secretKey);
}

// policyHash anchored on-chain = keccak256 of the canonical policy document
// (the exact UTF-8 text shown in Step 3).
export function policyHashOf(policyText) {
  return '0x' + bytesToHex(keccak_256(new TextEncoder().encode(policyText)));
}

export function buildRegisterCalldata(publicKey, sig) {
  // registerVault(bytes,bytes): head = two offsets, then length-prefixed tails.
  const head = word((64).toString(16)) + word((64 + 32 + Math.ceil(publicKey.length * 2 / 64) * 32).toString(16));
  return '0x' + selector('registerVault(bytes,bytes)') + head + encBytes(publicKey) + encBytes(sig);
}

export function buildAnchorCalldata(owner, policyHash, publicKey, sig) {
  // anchorPolicy(address,bytes32,bytes,bytes): static head (address, bytes32,
  // two offsets), then tails. Head size = 4 words = 128 bytes.
  const pkTailBytes = 32 + Math.ceil(publicKey.length / 32) * 32;
  const head = encAddress(owner) + encBytes32(policyHash)
    + word((128).toString(16)) + word((128 + pkTailBytes).toString(16));
  return '0x' + selector('anchorPolicy(address,bytes32,bytes,bytes)') + head + encBytes(publicKey) + encBytes(sig);
}

// Read-only vault status: Registry.getVault + sbt() cross-check + SBT balance/tokenId.
export async function fetchVaultState(address) {
  const gvData = '0x' + selector('getVault(address)') + encAddress(address);
  const sbtData = '0x' + selector('sbt()');
  const [gvRaw, sbtRaw] = await Promise.all([
    rpc(XLAYER_RPC, 'eth_call', [{ to: REGISTRY_ADDRESS, data: gvData }, 'latest']),
    rpc(XLAYER_RPC, 'eth_call', [{ to: REGISTRY_ADDRESS, data: sbtData }, 'latest']),
  ]);
  const w = decodeWords(gvRaw);
  const pqPubKeyHash = '0x' + bytesToHex(w[0]);
  const lastPolicyHash = '0x' + bytesToHex(w[1]);
  const anchorCount = Number(wordToBigInt(w[2]));
  const registeredBlock = Number(wordToBigInt(w[3]));
  const sbtFromRegistry = '0x' + bytesToHex(w.length ? decodeWords(sbtRaw)[0].slice(12) : []);
  const registered = registeredBlock > 0;
  let sbtBalance = null, sbtTokenId = null;
  if (registered) {
    const balData = '0x' + selector('balanceOf(address)') + encAddress(address);
    const tidData = '0x' + selector('tokenIdOf(address)') + encAddress(address);
    const [balRaw, tidRaw] = await Promise.all([
      rpc(XLAYER_RPC, 'eth_call', [{ to: SBT_ADDRESS, data: balData }, 'latest']),
      rpc(XLAYER_RPC, 'eth_call', [{ to: SBT_ADDRESS, data: tidData }, 'latest']),
    ]);
    sbtBalance = Number(wordToBigInt(decodeWords(balRaw)[0]));
    sbtTokenId = Number(wordToBigInt(decodeWords(tidRaw)[0]));
  }
  return {
    address, registered, pqPubKeyHash, lastPolicyHash, anchorCount, registeredBlock,
    sbtFromRegistry, sbtAddressMatches: sbtFromRegistry.toLowerCase() === SBT_ADDRESS.toLowerCase(),
    sbtBalance, sbtTokenId,
  };
}

// Mainnet verification: eth_call to the ML-DSA-65 precompile with pk || sig || msg.
// Returns true/false from the last byte of the 32-byte word, plus the raw result.
export async function verifyOnMainnet(publicKey, sig, msg) {
  const data = new Uint8Array(publicKey.length + sig.length + msg.length);
  data.set(publicKey, 0);
  data.set(sig, publicKey.length);
  data.set(msg, publicKey.length + sig.length);
  const raw = await rpc(XLAYER_RPC, 'eth_call', [{ to: ML_DSA_PRECOMPILE, data: '0x' + bytesToHex(data) }, 'latest']);
  const bytes = hexToBytes(raw.replace(/^0x/, ''));
  return { valid: bytes.length > 0 && bytes[bytes.length - 1] === 1, raw, calldataBytes: data.length };
}
