# PQ Shield 技术可行性 Spike 定案报告

- 时间：2026-12-30 21:06–21:10 CST
- 范围：只读/本地实测，未广播任何交易、未动钱包私钥、未花钱
- **定案：A 层（主网原生验签）成立——但限定在「合约级验签」**
  X Layer 主网 ML-DSA-65 验证预编译已实测可用：我方本地生成的 ML-DSA-65 签名经主网 eth_call 返回 `0x…01`，篡改签名返回 `0x…00`。PQ Shield 可以把 PQ 验签真正放进主网合约流程，不是只能锚定＋链下验签。账户级仍是 ECDSA（见风险 4），产品叙事必须写「合约级后量子验签」，不能写「钱包已量子安全」。

## 1. 官方 PQ 文档与地址清单

官方 PQ 文档页 https://web3.okx.com/zh-hans/explorer/x-layer/evm/post-quantum 本轮直读失败（抓取被拒），内容改由其指向的官方 SDK 仓库原文 + OKX 官方 Learn 文章 + 我方链上实测三方互证，页面原文逐字内容记为**未直读**。

实际读到并实测的地址/接口：

| 项 | 值 | 来源/证据 |
|---|---|---|
| ML-DSA-65 验证预编译 | `0x786c617965720000000000000000000000000100` | okx/xlayer-sdk 仓库 README + pqc/js README；主网实测通过（见 §3） |
| SLH-DSA-SHA2-128s 验证预编译 | `0x786c617965720000000000000000000000000101` | 同上；主网 eth_getCode 同预编译形态，未做签名实测 |
| ML-DSA 输入格式 | `pk(1952) ‖ sig(3309) ‖ msg(任意长)`，无 selector/长度前缀；输出 32 字节词，1=有效 0=无效 | pqc/js README |
| ML-DSA 预编译 gas | `9000 + 6 × ceil(msg.len/32)`，32 字节摘要 = 9006；官方注「not final」 | pqc/js README |
| SLH-DSA 输入格式 | `pk(32) ‖ msg(32) ‖ sig(7856)` = 7920 字节；gas 30000 flat（官方注可能变） | pqc/js README |
| PQSBT 合约地址 | **未公布/读不到**：官方文档与 SDK 仓库均未给出；第三方追踪称主网已有 4,354 枚 PQSBT mint（2026-12-28）且合约在 Sourcify 未验证，我方未拿到地址，不引用 | 搜索无官方源 |
| SmartWallet / Factory 地址 | **未公布/读不到**：同上，第三方称主网 Factory 部署数千个钱包、合约未验证，官方未发地址表；外部开发者在 xlayer-sdk 的 Issue #2 索要主网地址/审计已数日未获回复 | 搜索无官方源 |
| EoaPolicy / XLayerDelegateWhitelist | 第三方称主网存在且为单 EOA 管理、无多签/时间锁；**我方未直读、地址未拿到**，PQ Shield 设计不依赖它们 | quantumcrypto.dev（第三方，未证实） |

结论：PQ Shield 只依赖两个预编译地址即可，不依赖 PQSBT/Factory——避开未公布地址区是正确路线；SBT 自己发，不用官方 PQSBT。

## 2. 官方 SDK 现状

### okx/xlayer-sdk（2025-12-02 建仓，27 commits，0 releases）
- `pqc/js` 包名 `xlayer-pqc`，子路径 `xlayer-pqc/ml-dsa`、`xlayer-pqc/slh-dsa`；**未发布 npm**（我方实测 `npm view xlayer-pqc` 返回 404），README 明示只能从仓库 checkout 本地安装；Rust crates 同样未上 crates.io。
- API 形态（JS）：`generate()`、`keygenFromSeed(seed32)`、`sign(secretKey, msg)`（hedged）、`signDeterministic(...)`、`verify(publicKey, msg, sig)`、`encodeVerifyInput(pk, sig, msg)`、`ethCallRequest(input)`、`estimateGas(msgLen)`；ESM only，Node ≥20.19，底层是 `@noble/post-quantum` 钉版 0.7.1。
- **README 自述限制（已过时）**：根 README 写「两预编译只在测试网、主网未上」——与主网实测矛盾（见 §3），属文档滞后于 xlayer-reth v0.0.8.2 硬分叉（主网激活块 79,227,000，2026-12-23/24 官方宣布主网上线）。

### okx/js-wallet-sdk
- npm 上 `@okxweb3/coin-ethereum` 最新 2.5.5（我方实测 npm view 确认）、`@okxweb3/coin-base` 2.1.2，2026-12-29/30 刚加入 ML-DSA 代码（第三方代码审读）：仅 Ethereum 系、仅原始消息签名、密钥派生走未合并的 SLIP-0010 PR 的 OKX 本地路径；无 SLH-DSA、无 X Layer 预编译 calldata 助手、要求 Node 24.8+ 或浏览器原生 WebCrypto ML-DSA，浏览器/扩展兼容性官方未验证。
- 对 PQ Shield 的意义：钱包内 PQ 密钥生成可用它做叙事对齐，但核心签名/验签链用 noble + 预编译即可，不必等它。

## 3. 链上只读实测（2026-12-30 21:0x CST，我方原型直连 RPC）

| 探测 | 主网 chainId 196（rpc.xlayer.tech） | 测试网 chainId 1952（testrpc.xlayer.tech/terigon） |
|---|---|---|
| eth_chainId | `0xc4` = 196 ✅ | `0x7a0` = 1952 ✅ |
| eth_blockNumber | `0x4c2ac95` = 79,867,029（已过激活块 79,227,000） | `0x2fda4d0` = 50,177,232（已过其激活块 48,577,000） |
| eth_getCode（两预编译） | 均为 `0x`（预编译无字节码，属预期形态，不代表不存在） | 同左 |
| **eth_call ML-DSA 预编译·有效签名** | **`0x…01` ✅** | **`0x…01` ✅** |
| **eth_call ML-DSA 预编译·篡改签名** | **`0x…00` ✅** | **`0x…00` ✅** |

关键含义：我方用 `@noble/post-quantum` 0.6.1（xlayer-pqc 钉的是 0.7.1）在本地签的名，被主网预编译直接接受——字节级兼容已实证，不必非用官方未发布包。

## 4. 本地原型（已跑通）

- 代码：`prototype.mjs`（同目录），运行输出：`run-output.json` / `run-output.txt`
- 库：`@noble/post-quantum` **0.6.1**（npm 正常安装）＋ `@noble/hashes`（keccak256）
- 流程实测结果：ML-DSA-65 keygen（演示种子派生）→ 公钥 1952 字节 / 私钥 4032 字节 → 对示例保险柜策略消息签名 3309 字节 → 本地验签 valid=**true**、篡改=**false** → 公钥 keccak256 哈希 `0x662eb997991504e27bacccef6d35ace322385439b954deb590edde393664ddb6` → 组装预编译 calldata 5361 字节（策略原文版）→ 主网/测试网 eth_call 双双验签通过（§3）

## 5. PQ Shield 合约设计建议

只存哈希、不存大字节：公钥 1952B＋签名 3309B 全量上链既贵又没必要；验签时由前端把 pk/sig 作为 calldata 传入，合约 staticcall 预编译验签后只存 `keccak256(pk)` 与策略哈希。

```solidity
interface IPQShieldRegistry {
    // 注册：验签一条绑定 msg.sender 的声明后，登记 pqPubKeyHash 并铸 SBT
    function registerVault(bytes calldata pqPubKey, bytes calldata pqSig) external;
    // 策略变更：新策略哈希必须带有效 PQ 签名（digest = 策略哈希本身，32B，gas 9006）
    function updatePolicy(bytes32 policyHash, bytes calldata pqPubKey, bytes calldata pqSig) external;
    // 任意消息的 PQ 授权验签（保险柜执行前调用）
    function verifyPQ(bytes32 digest, bytes calldata pqPubKey, bytes calldata pqSig) external view returns (bool);
    event VaultRegistered(address indexed owner, bytes32 pqPubKeyHash);
    event PolicyUpdated(address indexed owner, bytes32 policyHash);
}
interface IPQShieldSBT { // ERC-721 子集，禁止 transfer（soulbound），register 时铸
    function mintShield(address owner, bytes32 pqPubKeyHash) external; // 仅 Registry 可调
}
```
内部验签固定写法：`ML_DSA.staticcall(abi.encodePacked(pk, sig, digest))`，校验返回 32 字节且 ==1，并校验 `keccak256(pk) == 已登记 pqPubKeyHash`（防换钥）。

gas 量级（估算，未上链实测）：预编译验签 9,006（32B 摘要）；register 一次约 60k–120k gas（验签＋2–3 个存储槽＋SBT 铸造＋事件）；updatePolicy 约 50k–90k。calldata 大头是 pk+sig 约 5.3KB，若走交易提交约多 40k–85k gas——可用「摘要模式」（消息固定 32B）把总量压在上述区间。X Layer gas 单价极低，单次成本预计 < $0.01 量级（估算，未实测 gasPrice 换算）。

量子暴露评分（面板，链下计算、结果哈希可锚定）：地址类型（EOA 公钥已暴露 +分）、是否登记 PQ 密钥、是否启用 PQ 策略验签、资产集中度、历史签名复用——规则写在提交文档里即可，不必上链。

## 6. 风险清单

1. **文档与实现脱节**：官方 SDK README 仍写主网未上，评委若按文档理解可能质疑——提交材料里直接附主网 eth_call 复现步骤＋我方验证交易/调用证据，把「实测主网可用」写成卖点（文档滞后、我方实证）。
2. **预编译 gas 官方注 not final**、SLH gas 可能变：合约不要硬编码 gas 值，staticcall 转发充足 gas 并做失败回退。
3. **底层库未审计**：链侧 ML-DSA 基于 libcrux-ml-dsa 预发布版（官方 README 自述未独立审计）；noble 侧相对成熟。安全声明里如实标注，不吹「已审计」。
4. **账户层未变**：主网 EOA/OKX Wallet 仍 ECDSA 签名，PQ 只是合约验签层；OKX Wallet 消费端 PQ 功能官方称准备中、未上线。产品文案严守此边界，避免被评委抓夸大（条款禁止伪造功能）。
5. **官方 PQ 账户体系（PQSBT/Factory/7702 delegate）地址未公布、合约未验证、单钥管理**：不接入、不依赖，只做独立 Registry＋自有 SBT。
6. **xlayer-pqc 未发布 npm**：构建直接用 noble（已实证字节兼容），或从仓库 checkout vendoring，二选一在文档写明版本钉死。
7. 赛程风险不变：截止 2027-01-06 23:59 UTC，只评活动期内新开发，Registry＋前端＋demo 必须留足部署与录制时间。

## 7. 证据文件（同目录）
- `prototype.mjs` — 原型源码
- `run-output.json` / `run-output.txt` — 实际运行输出（含主网/测试网 eth_call 原始返回）
- `package.json` / `node_modules` — 依赖（@noble/post-quantum 0.6.1）
