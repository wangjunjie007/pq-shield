# PQ Shield 前端 MVP 自检报告

- 时间：2026-12-30 21:1x CST
- 方式：`node selftest.mjs` 跑与浏览器页面**同一份** `src/core.js`；dev server 另行 curl 回读；`vite build` 打包验证
- 边界：全程只读 eth_call / 公开行情接口，未广播交易、未动任何钱包私钥、未花钱。自检用的 ML-DSA 密钥为当场随机生成的一次性演示密钥，跑完即弃
- 原始日志：`selftest-output.txt` / `selftest-output.json`（同目录）
- 截图：本执行环境无浏览器，页面截图未做，待父级用浏览器打开 dev server 补拍；功能证据以同代码路径的自检日志为准

## 逐步结果

### 1 · 量子风险体检（示例地址 0xec791567fede6feed862b788e207c52df3b7c96c，X Layer 主网只读）
- 余额：0.004418121447031239 OKB（原始 hex `0xfb2420f6cc1c7`，工具换算）；OKB 参考价 $87.4（OKX 公开行情）→ 约 $0.39
- 出账交易数（nonce）：226；合约判定：EOA（eth_getCode 为空）
- 以太坊主网探针：0.01603927495454255 ETH、出账 1289（跨链复用信号的探针数据）
- **QES 总分 25 / 等级 Medium**，逐项：
  - 公钥已暴露 +25（scored）：X Layer 出账 226 笔，公钥可由历史签名恢复
  - 沉睡资产 unknown（未计分）：有余额，但最近活动时间需索引器，裸 RPC 定不了
  - 大额暴露 +0（scored）：$0.39，低于 $10k 档；注明未含代币持仓
  - 经典授权面 unknown（未计分）：allowance 扫描需代币索引器，本版未接
  - 跨链复用 +0（scored）：已探 2 条链均有活动；草案 +10 需 ≥3 条链有活动，本版只探 2 条，页面如实注明覆盖不足
  - 合约账户 +0（scored）：EOA
- 未知项 2 个，均按规则标 unknown、0 分、写明原因，无编造

### 2 · ML-DSA-65 密钥生成（浏览器同代码路径，@noble/post-quantum 0.6.1）
- 公钥 1952 B / 私钥 4032 B
- 公钥 keccak256 哈希（本次自检实例）：`0x84108de1199be5a0969426a5e20c1caa84395fc9df4695619732ebda6d36192d`
- 页面口径：私钥只存标签页内存，页面明示不上传、不落盘

### 3 · 保险柜策略签名（预置示例策略，356 B）
- 策略含：日限额 1,000 USDT 等值、白名单出金（冷钱包＋交易所充值地址）、新收款方须 PQ 签名登记＋24h 冷静期、经典密钥疑似泄露时以 PQ 签名声明为准
- 签名长度 3309 B；签名 keccak256：`0x875d48801c803717f19d2cdfa6d193388896ff430ad36fc0ad4deb5f580cbdcc`
- 本地验签：valid = true；篡改签名本地验签 = false

### 4 · 主网验签（核心卖点，eth_call → 预编译 0x786c617965720000000000000000000000000100，calldata = pk‖sig‖msg 共 5617 B）
- 真实签名：返回 `0x0000000000000000000000000000000000000000000000000000000000000001` → **VALID（真）**
- 篡改签名（第 100 字节翻转）：返回 `0x0000000000000000000000000000000000000000000000000000000000000000` → **REJECTED（假）**
- 正反例与预期完全一致，自检总判定 **PASS**

### 5 · 锚定与 SBT 区（2026-12-30 晚接通真实主网功能，`node selftest-anchor.mjs` 全 PASS，原始输出 selftest-anchor-output.json）
- 合约已部署 X Layer 主网：Registry `0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD`、SBT `0x2018Bba90213522554D62F01f91581726De9A8CE`，页面展示双地址＋OKLink 链接，旧 `NOT_DEPLOYED` 桩已拆除
- 只读回读路径（与页面 Step 05 同一 core 函数 fetchVaultState）：主钱包 0xec79…c96c 回读 registered=true、registeredBlock=79867795、anchorCount=1、lastPolicyHash=`0xa0c81e259cbaabeb1d0488c333b17bbd8063c7fd31dfea76536e0d89d2ac6e13`、SBT balanceOf=1、tokenId=1；Registry.sbt() 回读与页面 SBT 地址一致（sbtAddressMatches=true）
- 强互证：自检用 EXAMPLE_POLICY 算出的 policyHash 与链上 lastPolicyHash 逐字一致（`0xa0c81e…6e13`），证明页面锚定口径与已上链记录同源
- 签名口径（按合约源码）：registerVault 须 PQ 签 registerDigest(sender)=keccak256("PQShieldRegisterV1:"‖sender)；anchorPolicy 须 PQ 签 policyHash 本身。两者均用一次性密钥实测被主网预编译接受（eth_call 正例 valid=true）
- calldata 构造：registerVault 5412 B / anchorPolicy 5476 B，选择器 0x27db4d2d / 0x6b01fb02，并已用 ethers AbiCoder 交叉解码验证字段逐字回读无误
- 钱包写路径（连接 window.ethereum、切链 196、eth_sendTransaction 广播、回执轮询＋状态回读）已实现但**未在无头环境实测**，留待有钱包环境验收；未连接/未生成密钥/公钥与登记记录不一致时按钮禁用并给出原因（防 PubKeyMismatch 白烧 gas）
- 页面明示：本页 PQ 密钥仅存标签页内存、刷新即失、登记前请勿刷新

## 运行验证
- `npm run dev`（Vite 6.4.6）：http://127.0.0.1:5173/ 返回 200，`src/core.js` 与 noble 依赖模块均 200
- `npm run build`：成功，dist 约 JS 36.18 kB（gzip 14.42 kB）＋CSS 6.38 kB
- X Layer RPC CORS 实测：`Access-Control-Allow-Origin: *`，浏览器可直连，无需代理

## 遗留问题
1. 页面截图未做（本环境无浏览器），需父级补拍演示截图
2. QES 两个信号未接：沉睡资产（需最近活动时间）、经典授权面（需 allowance 索引）——已在页面标 unknown，后续接 OKLink/OKX Explorer 索引后可补齐；跨链复用目前只探 X Layer＋以太坊 2 条链
3. OKB 价格走 OKX 公开行情接口，浏览器端如遇区域限制会降级为 unknown（已处理，不计分）
4. 私钥备份/加密导出未做（PRODUCT.md Step 2 的正式版要求），当前为内存演示口径，页面已明示
5. ~~锚定/SBT 为桩~~ 已于 2026-12-30 晚接通（见上文第 5 节）：只读回读与签名口径自检全 PASS，钱包广播路径待有钱包环境实测
