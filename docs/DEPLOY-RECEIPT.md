# PQ Shield 主网部署回执（DEPLOY-RECEIPT）

执行时间：2026-12-30 21:19–21:21 CST｜网络：X Layer 主网（chainId 196）｜RPC：https://rpc.xlayer.tech
签名通道：项目钱包在本机离线签名后广播；私钥未落盘、未打印、未进入本仓库
硬上限执行结果：**总支出 0.0000426407 OKB ≤ 0.001 OKB 上限**（用了上限的 4.3%）

## 合约地址

| 合约 | 地址 |
|---|---|
| PQShieldRegistry | `0xD737eEA72d00F8516A78Eb97d00838EfC88A6cCD` |
| PQShieldSBT（构造内自动部署，registry.sbt() 回读） | `0x2018Bba90213522554D62F01f91581726De9A8CE` |

eth_getCode 回读：Registry 5514 字节（hex 长度）、SBT 8144 字节（hex 长度），均非空。

## 三笔交易

| # | 动作 | Tx Hash | 区块 | gasUsed | 实际费用 (OKB) |
|---|---|---|---|---|---|
| 1 | 部署 Registry（+SBT） | 0x3c34adaefcf97577efd74ada5f15440f3b1f6c6d82903332d956908bccf8e565 | 79867790 | 1,610,212 | 0.0000322042 |
| 2 | registerVault（主钱包首笔登记） | 0x4267fad5611abfeac86c301aa9d0bf1d932af1c50dd62f8e54638344c5ddda12 | 79867795 | 286,945 | 0.0000057389 |
| 3 | anchorPolicy（示例策略锚定） | 0x70388482f4c5a5826ecb8b10c42054d7de2ba71c788e4b46da0a124cfa2beb9e | 79867802 | 234,880 | 0.0000046976 |

浏览器链接：
- https://www.oklink.com/x-layer/tx/0x3c34adaefcf97577efd74ada5f15440f3b1f6c6d82903332d956908bccf8e565
- https://www.oklink.com/x-layer/tx/0x4267fad5611abfeac86c301aa9d0bf1d932af1c50dd62f8e54638344c5ddda12
- https://www.oklink.com/x-layer/tx/0x70388482f4c5a5826ecb8b10c42054d7de2ba71c788e4b46da0a124cfa2beb9e

gasPrice 全程 20,000,001 wei（每笔广播前回读）；三笔 receipt status 均为 1。

## 回读验收（逐项）

- [x] 部署前：余额 0.004418121447031239 OKB、nonce 226、三笔预估总费 0.0000431 OKB（3 倍口径 0.000129 < 余额）
- [x] registry.sbt() = 0x2018Bba90213522554D62F01f91581726De9A8CE；双合约 eth_getCode 非空
- [x] getVault(主钱包)：pqPubKeyHash = 0x2b04339bc1a03dc5a9031297a8f911779b1ff9b268a6e1630c628540e5b5f13b、registeredBlock 79867795
- [x] SBT balanceOf(主钱包) = 1；tokenIdOf = 1；totalMinted = 1
- [x] register tx 事件：SBT Transfer（mint）＋ Registry VaultRegistered 均在 receipt logs 中
- [x] anchorPolicy：policyHash = 0xa0c81e259cbaabeb1d0488c333b17bbd8063c7fd31dfea76536e0d89d2ac6e13（keccak256 of 前端 EXAMPLE_POLICY 原文，PQ 签名对象为该 32 字节摘要）；anchor tx 含 PolicyAnchored 事件
- [x] 锚定后 getVault：anchorCount = 1、lastPolicyHash 与上一致
- [x] tokenURI 可读且实时更新：解码为 "PQ Shield Pioneer #1"，attributes 含 PQ PubKey Hash、Anchor Count=1、Migration Stage=2、QES Score="Pending - computed off-chain"
- [x] 终态对账：主钱包 nonce 229（226+3）、余额 0.004375480704899202 OKB＝初始 −0.0000426407，与三笔费用逐笔相符

## PQ 密钥材料

- 新 ML-DSA-65 密钥对（@noble/post-quantum 0.6.1，与 spike/前端同路径）：公钥哈希 0x2b04339bc1a03dc5a9031297a8f911779b1ff9b268a6e1630c628540e5b5f13b
- 材料保管：PQ 密钥材料由团队离线保管（权限受限文件），未进入本仓库、未打印、未进日志
- registerVault 签名对象：keccak256("PQShieldRegisterV1:"‖主钱包地址)，本地 noble 验签通过后才广播；anchor 签名本地验签同样通过

## 备注

- 编排脚本（带状态落盘与 receipt 对账、防盲目重广播）：~/workspace/pq-shield/contracts/scripts/pq-deploy-mainnet.mjs；运行状态：hidden_files/deploy-state.json
- 部署 gasUsed 1,610,212 与本地 Hardhat 实测值一致；register/anchor 实测与主网模拟估算（290,559 / 237,911）偏差 <1.5%
- 全程无 revert、无重广播；云端密封签名未使用（许可链不含 196）
