// Local logic tests for PQShieldRegistry + PQShieldSBT.
//
// The real ML-DSA-65 verifier is an X Layer precompile and does not exist on
// a plain local EVM, so these tests etch MockMLDSAVerifier at the precompile
// address (hardhat_setCode). A "valid" mock signature is any 3309-byte array
// whose first byte is 0xA5; anything else is "invalid". These tests therefore
// validate contract control flow only (length checks, sender/key binding,
// replay guards, SBT behaviour, fail-closed verify). Real post-quantum
// verification is tested against mainnet in scripts/mainnet-simulation.mjs.
const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");

const PRECOMPILE = "0x786c617965720000000000000000000000000100";
const PK_LEN = 1952;
const SIG_LEN = 3309;

function fakePk(fill) {
  return ethers.hexlify(new Uint8Array(PK_LEN).fill(fill));
}
function fakeSig(valid) {
  const b = new Uint8Array(SIG_LEN);
  b[0] = valid ? 0xa5 : 0x00;
  return ethers.hexlify(b);
}

describe("PQShield (local logic, mock verifier etched at precompile)", function () {
  let registry, sbt, alice, bob;

  before(async function () {
    [alice, bob] = await ethers.getSigners();
    const Mock = await ethers.getContractFactory("MockMLDSAVerifier");
    const mock = await Mock.deploy();
    await mock.waitForDeployment();
    const code = await ethers.provider.getCode(await mock.getAddress());
    await network.provider.send("hardhat_setCode", [PRECOMPILE, code]);

    const Registry = await ethers.getContractFactory("PQShieldRegistry");
    registry = await Registry.deploy();
    await registry.waitForDeployment();
    sbt = await ethers.getContractAt("PQShieldSBT", await registry.sbt());
  });

  it("verifyPQ is fail-closed on garbage lengths and invalid sigs", async function () {
    const digest = ethers.keccak256(ethers.toUtf8Bytes("x"));
    assert.equal(await registry.verifyPQ(fakePk(1), fakeSig(true), digest), true);
    assert.equal(await registry.verifyPQ(fakePk(1), fakeSig(false), digest), false);
    assert.equal(await registry.verifyPQ("0x1234", fakeSig(true), digest), false);
  });

  it("registerVault succeeds with a valid sig, stores only the hash, mints SBT", async function () {
    const pk = fakePk(7);
    const tx = await registry.connect(alice).registerVault(pk, fakeSig(true));
    const rc = await tx.wait();
    console.log("    registerVault gasUsed (mock verifier):", rc.gasUsed.toString());
    assert.equal(await registry.pqPubKeyHashOf(alice.address), ethers.keccak256(pk));
    assert.equal(await sbt.balanceOf(alice.address), 1n);
    assert.equal(await sbt.ownerOf(1), alice.address);
    const uri = await sbt.tokenURI(1);
    const json = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
    assert.equal(json.name, "PQ Shield Pioneer #1");
    const attrs = Object.fromEntries(json.attributes.map((a) => [a.trait_type, a.value]));
    assert.equal(attrs["PQ PubKey Hash"], ethers.keccak256(pk));
    assert.equal(attrs["Anchor Count"], 0);
    assert.equal(attrs["Migration Stage"], 1);
    assert.match(String(attrs["QES Score"]), /off-chain/);
  });

  it("registerVault reverts on invalid sig and on double registration", async function () {
    await assert.rejects(registry.connect(bob).registerVault(fakePk(9), fakeSig(false)), /InvalidPQSignature/);
    await assert.rejects(registry.connect(alice).registerVault(fakePk(7), fakeSig(true)), /AlreadyRegistered/);
  });

  it("anchorPolicy succeeds with valid sig and updates SBT metadata live", async function () {
    const policyHash = ethers.keccak256(ethers.toUtf8Bytes("policy-v1"));
    const tx = await registry.connect(alice).anchorPolicy(alice.address, policyHash, fakePk(7), fakeSig(true));
    const rc = await tx.wait();
    console.log("    anchorPolicy gasUsed (mock verifier):", rc.gasUsed.toString());
    assert.equal(await registry.anchorCountOf(alice.address), 1n);
    assert.equal(await registry.lastPolicyHashOf(alice.address), policyHash);
    const uri = await sbt.tokenURI(1);
    const json = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
    const attrs = Object.fromEntries(json.attributes.map((a) => [a.trait_type, a.value]));
    assert.equal(attrs["Anchor Count"], 1);
    assert.equal(attrs["Migration Stage"], 2);
  });

  it("anchorPolicy reverts: replay, wrong key, tampered sig, other owner, unregistered", async function () {
    const policyHash = ethers.keccak256(ethers.toUtf8Bytes("policy-v1"));
    const policy2 = ethers.keccak256(ethers.toUtf8Bytes("policy-v2"));
    await assert.rejects(
      registry.connect(alice).anchorPolicy(alice.address, policyHash, fakePk(7), fakeSig(true)),
      /PolicyAlreadyAnchored/
    );
    await assert.rejects(
      registry.connect(alice).anchorPolicy(alice.address, policy2, fakePk(8), fakeSig(true)),
      /PubKeyMismatch/
    );
    await assert.rejects(
      registry.connect(alice).anchorPolicy(alice.address, policy2, fakePk(7), fakeSig(false)),
      /InvalidPQSignature/
    );
    await assert.rejects(
      registry.connect(bob).anchorPolicy(alice.address, policy2, fakePk(7), fakeSig(true)),
      /OwnerMustBeSender/
    );
    await assert.rejects(
      registry.connect(bob).anchorPolicy(bob.address, policy2, fakePk(7), fakeSig(true)),
      /NotRegistered/
    );
  });

  it("SBT is soulbound and mint is registry-only", async function () {
    await assert.rejects(sbt.connect(alice).transferFrom(alice.address, bob.address, 1), /Soulbound/);
    await assert.rejects(sbt.connect(alice).approve(bob.address, 1), /Soulbound/);
    await assert.rejects(sbt.connect(bob).mintShield(bob.address, ethers.ZeroHash), /OnlyRegistry/);
  });

  it("verifyPQ returns false (fail-closed) when the precompile is absent", async function () {
    // Fresh chain snapshot without the etched mock: use a second deployment
    // after clearing the code at the precompile address.
    await network.provider.send("hardhat_setCode", [PRECOMPILE, "0x"]);
    const digest = ethers.keccak256(ethers.toUtf8Bytes("x"));
    assert.equal(await registry.verifyPQ(fakePk(1), fakeSig(true), digest), false);
  });
});
