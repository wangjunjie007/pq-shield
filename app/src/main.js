import {
  EXAMPLE_POLICY, isAddress, quantumCheckup, generateVaultKeys, pubKeyHash,
  signPolicy, verifyLocal, tamperSig, verifyOnMainnet,
  REGISTRY_ADDRESS, SBT_ADDRESS, XLAYER_RPC, rpc,
  fetchRegisterDigest, signDigest, policyHashOf,
  buildRegisterCalldata, buildAnchorCalldata, fetchVaultState,
} from './core.js';

const $ = (id) => document.getElementById(id);
const state = { check: null, keys: null, signed: null };
const lookup = { vault: null, busy: false, error: null };
const wallet = { account: null, chainOk: false, busy: false, error: null };
let lang = 'en';
const t = (en, zh) => lang === 'zh' ? zh : en;

const ZH = {
  net: 'X Layer 主网',
  brandSub: '后量子保险柜',
  heroTitle: '看清你的量子风险。',
  heroAccent: '迈出后量子第一步。',
  heroSub: '用 3 分钟为任意 EVM 地址做体检。在本地签署保险柜策略，再交由 X Layer 主网验签。',
  badgeVerify: '主网验签', badgeKeys: '本地密钥',
  step: '步骤', nav1: '体检', nav2: '密钥', nav3: '签署策略', nav4: '验签', nav5: '锚定',
  s1Title: '量子风险体检', s1Tag: '只读 · 不签名、不授权',
  s1Desc: '输入 EVM 地址，利用 X Layer 主网公开数据评估量子暴露风险。无法测量的信号标记为「未知」，不计入评分。',
  addr: 'EVM 钱包地址', s1Btn: '开始体检',
  s1Fine: 'QES 是基于草案规则和链上公开数据的启发式风险指标，不构成安全审计。',
  thSignal: '信号', thPoints: '分值', thBasis: '依据',
  s2Title: '生成 PQ 保险柜密钥',
  s2Desc: '密钥对在当前标签页生成。私钥只保存在内存中，本页不会上传或写入磁盘。丢失私钥会中断策略签名的连续性，不会影响你的资产。',
  s2Btn: '生成 PQ 密钥对',
  kvPubHash: '公钥哈希 (keccak256)', kvSizes: '密钥长度',
  s2Backup: '我明白，关闭此标签页后私钥就会消失（演示版）。',
  s3Title: '签署保险柜策略', s3Tag: '声明与存证 · 非链上强制执行',
  s3Desc: '你可以修改下方的策略声明。签名覆盖框内显示的完整原文，作为声明的凭据。',
  s3Btn: '用 PQ 密钥签名',
  kvSigLen: '签名长度', kvSigHash: '签名哈希 (keccak256)', kvLocalVerify: '本地验签',
  s4Title: '在 X Layer 主网验签', s4Tag: '主网实证',
  s4Desc: '通过只读 eth_call 将公钥、签名和策略原文发送给 ML-DSA-65 验签预编译（0x786c…0100）。再改动签名的一个字节，对比两次结果。无需钱包、不发交易、不花 gas。',
  s4Btn: '主网验签', s4TamperBtn: '篡改签名并重验',
  validTitle: '真实签名', validTag: '原始签名', tamperTitle: '篡改签名', tamperTag: '改动 1 字节',
  s5Title: '锚定与 PQ SBT', s5Tag: '主网已部署',
  s5Desc: 'PQ Shield Registry 与灵魂绑定的 PQ Pioneer SBT 已部署在 X Layer 主网。可只读查询任意地址，或连接钱包登记本页的 PQ 公钥并锚定已签署的策略。下方所有状态都回读自链上，不做模拟。',
  s5Btn: '锚定当前策略 (anchorPolicy)',
  s5Addr: '要查询的地址', s5LookupBtn: '读取链上状态',
  s5Registered: '是否已登记', s5RegBlock: '登记区块', s5Anchors: '策略锚定次数',
  s5LastPolicy: '最近锚定的策略哈希', s5Sbt: '持有 PQ SBT',
  s5KeyWarn: '本页 PQ 密钥只存在于当前标签页内存中，刷新即丢失。请在刷新前完成登记；这个演示密钥不要当作长期保险柜密钥使用。',
  s5ConnectBtn: '连接钱包', s5RegisterBtn: '登记 PQ 密钥 (registerVault)',
  footer: 'PQ Shield · 为 X Layer × Pump.fun 后量子生态黑客松而建。',
  disclaimer: '后量子验签仅适用于合约层。你的钱包账户本身仍使用经典 ECDSA 签名。',
};

const labels = [...document.querySelectorAll('[data-i18n]')].map(el => [el, el.textContent]);
$('langToggle').addEventListener('click', () => {
  lang = t('zh', 'en');
  document.documentElement.lang = t('en', 'zh-CN');
  const toggle = $('langToggle').querySelector('span');
  toggle.textContent = t('中文', 'EN');
  toggle.lang = t('zh-CN', 'en');
  labels.forEach(([el, en]) => { el.textContent = t(en, ZH[el.dataset.i18n]); });
  $('addrInput').placeholder = t('0x… EVM address', '0x… EVM 地址');
  document.querySelector('.steps').ariaLabel = t('Vault workflow', '保险柜操作流程');
  renderCheckup();
  renderKeys();
  renderSignature();
  renderProof();
  renderVault();
  renderAnchor();
});

// The checkup is independent: key generation may start even without an address.
const steps = document.querySelectorAll('.steps a');
function updateProgress() {
  const proof = state.signed?.proof;
  const complete = [!!state.check, !!state.keys, !!state.signed,
    proof?.valid.result?.valid === true && proof?.tamper.result?.valid === false,
    !!(lookup.vault?.registered && lookup.vault.anchorCount > 0)];
  const current = complete[3] ? -1 : complete.lastIndexOf(true) + 1;
  steps.forEach((link, index) => {
    link.classList.toggle('done', complete[index]);
    if (index === current) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
    const status = complete[index] ? t('Completed', '已完成') : index === 4 ? t('Live on mainnet', '主网已部署') : '';
    link.setAttribute('aria-label', [link.lastElementChild.textContent, status].filter(Boolean).join(' · '));
  });
}

// Step 1 · public signals. Display the original evidence from the core as plain text.
const SIGNAL_NAMES = {
  'pubkey-exposed': ['Public key exposed', '公钥已暴露'],
  'dormant-assets': ['Dormant assets', '沉睡资产'],
  'value-at-risk': ['Value at risk', '大额暴露'],
  'approval-surface': ['Classical approvals', '经典授权面'],
  'cross-chain-reuse': ['Cross-chain reuse', '跨链复用'],
  'contract-account': ['Contract account', '合约账户'],
};
const LEVELS = { Low: '低', Medium: '中', High: '高', Critical: '极高' };
const input = $('addrInput');
let checking = false;
let checkError = null;

function renderCheckup() {
  const st = $('checkStatus');
  $('checkBtn').disabled = checking;
  $('checkBtn').setAttribute('aria-busy', checking);
  st.classList.toggle('err', !!checkError);
  input.setAttribute('aria-invalid', checkError === 'invalid');
  if (checking) st.textContent = t('Reading X Layer mainnet…', '正在读取 X Layer 主网数据…');
  else if (checkError === 'invalid') st.textContent = t('Enter 0x followed by 40 hexadecimal characters.', '请输入 0x 和 40 位十六进制字符。');
  else st.textContent = checkError ? t('Checkup failed: ', '体检失败：') + checkError.message : '';

  const r = state.check;
  $('checkResult').classList.toggle('hidden', !r);
  updateProgress();
  if (!r) return;
  $('gaugeNum').textContent = r.score;
  const scoreWrap = document.querySelector('.score-wrap');
  scoreWrap.dataset.level = r.level;
  scoreWrap.style.setProperty('--score', r.score + '%');
  $('levelPill').textContent = t(`${r.level} risk`, `${LEVELS[r.level]}风险`) + ` · ${r.score}/100`;
  $('scoreFacts').textContent = [
    r.isContract ? t('Contract', '合约') : 'EOA',
    `${r.balanceOkb} OKB`,
    t('Outgoing tx: ', '转出交易：') + r.outgoingTxCount,
    r.ethereum ? `Ethereum: ${r.ethereum.balanceEth} ETH, ${t('outgoing', '转出')} ${r.ethereum.nonce}` : t('ETH probe unavailable', '以太坊数据不可用'),
    r.unknownCount ? t(`${r.unknownCount} unknown (not scored)`, `${r.unknownCount} 项未知（未计分）`) : '',
  ].filter(Boolean).join('  ·  ');
  const body = $('itemsBody');
  body.replaceChildren();
  for (const item of r.items) {
    const tr = body.insertRow();
    const names = SIGNAL_NAMES[item.id];
    tr.insertCell().textContent = names ? t(...names) : item.id;
    const points = tr.insertCell();
    const unknown = item.status === 'unknown';
    points.className = unknown ? 'pts unknown' : 'pts';
    const label = document.createElement('span');
    label.textContent = unknown ? t('unknown', '未知') : '+' + item.points;
    points.append(label);
    const detail = tr.insertCell();
    detail.lang = 'en';
    detail.textContent = item.detail;
  }
}

input.addEventListener('input', () => {
  if (!state.check && !checkError) return;
  state.check = checkError = null;
  renderCheckup();
});
document.querySelector('.address-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (checking) return;
  const addr = input.value.trim();
  state.check = null;
  checkError = isAddress(addr) ? null : 'invalid';
  checking = !checkError;
  renderCheckup();
  if (!checking) return;
  try {
    const r = await quantumCheckup(addr);
    if (addr === input.value.trim()) state.check = r;
  } catch (e) {
    if (addr === input.value.trim()) checkError = e;
  } finally {
    checking = false;
    renderCheckup();
  }
});

// Steps 2–3 · only the current key and the exact signed text can own a proof.
function renderKeys() {
  $('keyResult').classList.toggle('hidden', !state.keys);
  $('signBtn').disabled = !state.keys;
  if (!state.keys) return;
  const pub = state.keys.publicKey.length, secret = state.keys.secretKey.length;
  $('keySizes').textContent = t(`Public ${pub} B · Secret ${secret} B (memory only)`, `公钥 ${pub} B · 私钥 ${secret} B（仅内存）`);
}

function renderSignature() {
  $('signResult').classList.toggle('hidden', !state.signed);
  $('signStatus').textContent = state.keys ? '' : t('Generate a key pair first.', '请先生成密钥对。');
  if (!state.signed) return;
  $('sigLen').textContent = state.signed.sig.length + t(' bytes', ' 字节');
  $('localVerify').textContent = state.signed.local ? t('Valid ✓', '有效 ✓') : t('INVALID', '无效');
  $('localVerify').classList.toggle('err', !state.signed.local);
}

function resetSignature() {
  state.signed = null;
  $('sigHash').textContent = '';
  renderSignature();
  renderProof();
}

$('keygenBtn').addEventListener('click', () => {
  state.keys = generateVaultKeys();
  $('pubHash').textContent = pubKeyHash(state.keys.publicKey);
  $('backupCheck').checked = false;
  renderKeys();
  resetSignature();
});

$('policyText').value = EXAMPLE_POLICY;
$('policyText').addEventListener('input', () => {
  if (state.signed) resetSignature();
});
$('signBtn').addEventListener('click', () => {
  if (!state.keys) return;
  const text = $('policyText').value;
  const { msg, sig, sigHash } = signPolicy(text, state.keys.secretKey);
  const local = verifyLocal(state.keys.publicKey, msg, sig);
  state.signed = { msg, sig, local, proof: { valid: {}, tamper: {} } };
  $('sigHash').textContent = sigHash;
  renderSignature();
  renderProof();
});

// Step 4 · each call has its own pending, error and verdict states.
function renderProof() {
  const proof = state.signed?.proof;
  const errors = [];
  for (const id of ['valid', 'tamper']) {
    const { busy, result, error } = proof?.[id] ?? {};
    const label = $(id + 'Result');
    const box = label.closest('.verify-box');
    const button = box.querySelector('button');
    button.disabled = !proof || !!busy;
    button.setAttribute('aria-busy', !!busy);
    let status = 'pending';
    let title = proof ? t('Ready to verify', '可以验签') : t('Awaiting signature', '等待签名');
    let icon = 'wave';
    if (result) {
      status = result.valid ? 'ok' : 'bad';
      title = result.valid ? 'VALID' : 'REJECTED';
      icon = result.valid ? 'check' : 'cross';
    } else if (busy) {
      status = 'busy';
      title = t('Verifying…', '主网验签中…');
    } else if (error) {
      status = 'error';
      title = t('Call failed', '调用失败');
      icon = 'warning';
      errors.push(box.querySelector('h3').textContent + ': ' + error.message);
    }
    box.dataset.state = status;
    box.querySelector('.seal use').setAttribute('href', '#' + icon);
    label.className = 'vb-result ' + status;
    label.textContent = title;
    $(id + 'Raw').textContent = result ? `eth_call → ${result.raw} · calldata ${result.calldataBytes} B` : '';
  }
  if (proof?.valid.result?.valid === false || proof?.tamper.result?.valid === true) {
    errors.push(t('Unexpected mainnet verdict. Check both results.', '主网返回与预期不符，请核对两组结果。'));
  }
  const st = $('verifyStatus');
  st.classList.toggle('err', !!errors.length);
  st.textContent = errors.join(' · ');
  updateProgress();
}

async function runVerify(id) {
  const signed = state.signed;
  if (!signed || signed.proof[id].busy) return;
  signed.proof[id] = { busy: true };
  renderProof();
  try {
    const sig = id === 'valid' ? state.signed.sig : tamperSig(state.signed.sig);
    const r = await verifyOnMainnet(state.keys.publicKey, sig, state.signed.msg);
    signed.proof[id] = { result: r };
  } catch (error) {
    signed.proof[id] = { error };
  }
  // An edit, a new key or a second signing may have superseded this request.
  if (state.signed === signed) renderProof();
}

$('verifyBtn').addEventListener('click', () => runVerify('valid'));
$('tamperBtn').addEventListener('click', () => runVerify('tamper'));
renderSignature();
renderProof();

// Step 5 · mainnet anchoring. Read paths are eth_call only. Writes are built
// locally and sent exclusively through the user's injected wallet; every
// post-transaction status shown here is re-read from the chain.
const ZERO32 = '0x' + '0'.repeat(64);

function renderVault() {
  const v = lookup.vault;
  $('vaultBtn').disabled = lookup.busy;
  $('vaultBtn').setAttribute('aria-busy', lookup.busy);
  const st = $('vaultStatus');
  st.classList.toggle('err', !!lookup.error);
  st.textContent = lookup.busy ? t('Reading Registry on X Layer mainnet…', '正在回读主网 Registry…')
    : lookup.error ? t('Lookup failed: ', '查询失败：') + lookup.error.message : '';
  $('vaultResult').classList.toggle('hidden', !v);
  if (!v) { updateProgress(); return; }
  $('vaultRegistered').textContent = v.registered ? t('Yes', '是') : t('No', '否');
  $('vaultBlock').textContent = v.registered ? String(v.registeredBlock) : '—';
  $('vaultAnchors').textContent = String(v.anchorCount);
  $('vaultLastPolicy').textContent = v.lastPolicyHash === ZERO32 ? '—' : v.lastPolicyHash;
  $('vaultSbt').textContent = v.registered
    ? `${v.sbtBalance} · tokenId ${v.sbtTokenId}` : '0';
  updateProgress();
}

async function runVaultLookup(addr) {
  lookup.busy = true; lookup.error = null; lookup.vault = null;
  renderVault(); renderAnchor();
  try {
    lookup.vault = await fetchVaultState(addr);
  } catch (e) { lookup.error = e; }
  lookup.busy = false;
  renderVault(); renderAnchor();
}

document.querySelector('.vault-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (lookup.busy) return;
  const addr = $('vaultInput').value.trim() || wallet.account || state.check?.address || '';
  if (!isAddress(addr)) {
    lookup.error = new Error(t('Enter a valid EVM address to look up.', '请输入有效的 EVM 地址。'));
    lookup.vault = null; renderVault(); return;
  }
  $('vaultInput').value = addr;
  runVaultLookup(addr);
});

// The vault record that matters for register/anchor is the connected account's.
const accountVault = () =>
  (wallet.account && lookup.vault?.address?.toLowerCase() === wallet.account.toLowerCase())
    ? lookup.vault : null;

function anchorHints() {
  const hints = [];
  if (!window.ethereum) hints.push(t('No injected wallet detected (OKX Wallet / MetaMask). Install or unlock one — this page cannot connect without it.', '未检测到注入式钱包（OKX Wallet / MetaMask）。请安装或解锁钱包，本页无法在没有钱包时连接。'));
  else if (!wallet.account) hints.push(t('Connect a wallet to register or anchor.', '连接钱包后才能登记或锚定。'));
  else if (!wallet.chainOk) hints.push(t('Wallet is not on X Layer mainnet (chainId 196). Switch networks in the wallet.', '钱包不在 X Layer 主网（chainId 196），请在钱包内切换网络。'));
  if (wallet.account && !state.keys) hints.push(t('Generate a PQ key pair in Step 2 first.', '请先在第 2 步生成 PQ 密钥对。'));
  const v = accountVault();
  if (wallet.account && state.keys && v?.registered
      && v.pqPubKeyHash.toLowerCase() !== pubKeyHash(state.keys.publicKey).toLowerCase()) {
    hints.push(t('This address is registered with a different PQ key than this page\'s in-memory key. Anchoring with this page\'s key would revert (PubKeyMismatch) — the registered key is required.', '该地址登记的是另一把 PQ 公钥，与本页内存中的密钥不一致。用本页密钥锚定会被合约拒绝（PubKeyMismatch），必须使用登记时的那把密钥。'));
  }
  return hints;
}

function renderAnchor() {
  const v = accountVault();
  const keyBound = !!(v?.registered && state.keys
    && v.pqPubKeyHash.toLowerCase() === pubKeyHash(state.keys.publicKey).toLowerCase());
  const base = !!(wallet.account && wallet.chainOk && !wallet.busy);
  $('registerBtn').disabled = !(base && state.keys && v && !v.registered);
  $('anchorBtn').disabled = !(base && state.keys && keyBound);
  $('connectBtn').disabled = wallet.busy || !window.ethereum;
  $('connectBtn').querySelector('span').textContent = wallet.account
    ? t(`Connected: ${wallet.account.slice(0, 6)}…${wallet.account.slice(-4)}`, `已连接：${wallet.account.slice(0, 6)}…${wallet.account.slice(-4)}`)
    : t('Connect wallet', '连接钱包');
  const st = $('walletStatus');
  const hints = anchorHints();
  st.classList.toggle('err', !!wallet.error);
  st.textContent = wallet.error ? wallet.error.message : hints.join(' ');
}

async function ensureXLayer() {
  const chainId = await window.ethereum.request({ method: 'eth_chainId' });
  if (chainId === '0xc4') { wallet.chainOk = true; return; }
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xc4' }] });
  } catch (e) {
    if (e?.code === 4902) {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{ chainId: '0xc4', chainName: 'X Layer Mainnet', rpcUrls: [XLAYER_RPC],
          nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, blockExplorerUrls: ['https://www.oklink.com/xlayer'] }],
      });
    } else throw e;
  }
  wallet.chainOk = (await window.ethereum.request({ method: 'eth_chainId' })) === '0xc4';
}

$('connectBtn').addEventListener('click', async () => {
  if (!window.ethereum || wallet.busy) return;
  wallet.busy = true; wallet.error = null; renderAnchor();
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    await ensureXLayer();
    wallet.account = accounts?.[0] ?? null;
    if (wallet.account) { $('vaultInput').value = wallet.account; runVaultLookup(wallet.account); }
  } catch (e) { wallet.error = e; }
  wallet.busy = false; renderAnchor();
});

if (window.ethereum?.on) {
  window.ethereum.on('accountsChanged', (accs) => {
    wallet.account = accs?.[0] ?? null;
    if (wallet.account) { $('vaultInput').value = wallet.account; runVaultLookup(wallet.account); }
    renderAnchor();
  });
  window.ethereum.on('chainChanged', () => {
    wallet.chainOk = false; ensureXLayer().catch(() => {}).finally(renderAnchor);
  });
}

async function sendViaWallet(data, pendingText) {
  const st = $('anchorStatus');
  st.classList.remove('err');
  st.textContent = pendingText;
  const hash = await window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [{ from: wallet.account, to: REGISTRY_ADDRESS, data }],
  });
  st.textContent = t(`Transaction sent: ${hash} — waiting for confirmation…`, `交易已发送：${hash}，等待确认…`);
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc(XLAYER_RPC, 'eth_getTransactionReceipt', [hash]);
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error(t(`Transaction reverted on-chain: ${hash}`, `交易在链上被回滚：${hash}`));
      return hash;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(t(`No receipt after 120s for ${hash} — check the explorer before retrying.`, `120 秒内未见回执：${hash}，重试前请先在浏览器核对。`));
}

$('registerBtn').addEventListener('click', async () => {
  if (!wallet.account || !state.keys || wallet.busy) return;
  wallet.busy = true; renderAnchor();
  const st = $('anchorStatus');
  try {
    // Registration digest binds the PQ signature to this exact sender address.
    const digest = await fetchRegisterDigest(wallet.account);
    const sig = signDigest(digest, state.keys.secretKey);
    const data = buildRegisterCalldata(state.keys.publicKey, sig);
    const hash = await sendViaWallet(data, t('Signing the registration digest with the PQ key and asking the wallet to broadcast registerVault…', '用 PQ 密钥签署登记摘要，并请钱包广播 registerVault…'));
    st.innerHTML = '';
    st.append(t(`Registered on mainnet. Tx: `, `已在主网登记。交易：`),
      Object.assign(document.createElement('a'), { href: `https://www.oklink.com/xlayer/tx/${hash}`, target: '_blank', rel: 'noopener', textContent: hash, className: 'chain-link' }));
    await runVaultLookup(wallet.account);
  } catch (e) { st.classList.add('err'); st.textContent = t('Register failed: ', '登记失败：') + e.message; }
  wallet.busy = false; renderAnchor();
});

$('anchorBtn').addEventListener('click', async () => {
  if (!wallet.account || !state.keys || wallet.busy) return;
  wallet.busy = true; renderAnchor();
  const st = $('anchorStatus');
  try {
    // anchorPolicy verifies a PQ signature over policyHash itself (the
    // keccak256 of the exact policy text), not over the full text.
    const policyText = $('policyText').value;
    const ph = policyHashOf(policyText);
    const sig = signDigest(ph, state.keys.secretKey);
    const data = buildAnchorCalldata(wallet.account, ph, state.keys.publicKey, sig);
    const hash = await sendViaWallet(data, t('Signing the policy hash with the PQ key and asking the wallet to broadcast anchorPolicy…', '用 PQ 密钥签署策略哈希，并请钱包广播 anchorPolicy…'));
    st.innerHTML = '';
    st.append(t(`Policy anchored on mainnet. Tx: `, `策略已锚定到主网。交易：`),
      Object.assign(document.createElement('a'), { href: `https://www.oklink.com/xlayer/tx/${hash}`, target: '_blank', rel: 'noopener', textContent: hash, className: 'chain-link' }));
    await runVaultLookup(wallet.account);
  } catch (e) { st.classList.add('err'); st.textContent = t('Anchor failed: ', '锚定失败：') + e.message; }
  wallet.busy = false; renderAnchor();
});

$('keygenBtn').addEventListener('click', renderAnchor);
renderVault();
renderAnchor();
