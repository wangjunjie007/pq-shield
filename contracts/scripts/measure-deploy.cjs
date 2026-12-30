const { ethers } = require("hardhat");
async function main() {
  const [deployer] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory("PQShieldRegistry");
  const tx = await Registry.getDeployTransaction();
  const est = await ethers.provider.estimateGas({ ...tx, from: deployer.address });
  const registry = await Registry.deploy();
  const rc = await registry.deploymentTransaction().wait();
  const sbtAddr = await registry.sbt();
  const regCode = await ethers.provider.getCode(await registry.getAddress());
  const sbtCode = await ethers.provider.getCode(sbtAddr);
  console.log(JSON.stringify({
    deployEstimateGas_local: est.toString(),
    deployGasUsed_local_receipt: rc.gasUsed.toString(),
    registryRuntimeBytes: (regCode.length - 2) / 2,
    sbtRuntimeBytes: (sbtCode.length - 2) / 2,
    sbtAutoDeployedAt: sbtAddr,
  }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
