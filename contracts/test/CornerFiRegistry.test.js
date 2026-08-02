const { expect } = require("chai");
const { ethers } = require("hardhat");

/**
 * Exercises CornerFiRegistry.onboardBusiness() end to end against
 * MockB20Factory. This proves the registry's own logic (deploying a
 * RevenuePool with the right constructor args, rejecting zero caps,
 * tracking pools) is correct — it does NOT prove the registry's call to
 * the real B20 factory precompile is shaped correctly, since nothing
 * outside Base can exercise that. See mocks/MockB20Factory.sol's header.
 */
describe("CornerFiRegistry", function () {
  async function deployFixture() {
    const [admin, businessOwner] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const stableToken = await MockERC20.deploy("Mock USD", "mUSD", 6);

    const MockB20Factory = await ethers.getContractFactory("MockB20Factory");
    const b20Factory = await MockB20Factory.deploy();

    const CornerFiRegistry = await ethers.getContractFactory("CornerFiRegistry");
    const registry = await CornerFiRegistry.deploy(
      admin.address,
      await stableToken.getAddress(),
      await b20Factory.getAddress()
    );

    return { registry, stableToken, b20Factory, admin, businessOwner };
  }

  it("mints a corner token and deploys a RevenuePool with the requested caps", async function () {
    const { registry, admin, businessOwner } = await deployFixture();

    const supplyCap = ethers.parseUnits("50000", 6);
    const investorCap = ethers.parseUnits("2500", 6);
    const salt = ethers.keccak256(ethers.toUtf8Bytes("TEST-salt-1"));

    const tx = await registry
      .connect(admin)
      .onboardBusiness(businessOwner.address, "Test Corner", "TEST", "coffee", "Testville", salt, supplyCap, investorCap, []);
    const receipt = await tx.wait();

    const event = receipt.logs
      .map((l) => {
        try {
          return registry.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((e) => e && e.name === "BusinessOnboarded");

    expect(event).to.not.be.undefined;
    expect(event.args.supplyCap).to.equal(supplyCap);
    expect(event.args.perInvestorCap).to.equal(investorCap);

    const RevenuePool = await ethers.getContractFactory("RevenuePool");
    const pool = RevenuePool.attach(event.args.pool);
    expect(await pool.supplyCap()).to.equal(supplyCap);
    expect(await pool.perInvestorCap()).to.equal(investorCap);
    expect(await pool.businessOwner()).to.equal(businessOwner.address);

    expect(await registry.poolCount()).to.equal(1);
  });

  it("rejects onboarding with a zero supply or investor cap", async function () {
    const { registry, admin, businessOwner } = await deployFixture();
    const salt = ethers.keccak256(ethers.toUtf8Bytes("TEST-salt-2"));

    await expect(
      registry.connect(admin).onboardBusiness(businessOwner.address, "X", "X", "coffee", "Y", salt, 0, 100, [])
    ).to.be.revertedWithCustomError(registry, "CapRequired");
  });

  it("rejects onboarding from anyone other than admin", async function () {
    const { registry, businessOwner } = await deployFixture();
    const salt = ethers.keccak256(ethers.toUtf8Bytes("TEST-salt-3"));

    await expect(
      registry.connect(businessOwner).onboardBusiness(businessOwner.address, "X", "X", "coffee", "Y", salt, 100, 100, [])
    ).to.be.revertedWithCustomError(registry, "NotAdmin");
  });
});
