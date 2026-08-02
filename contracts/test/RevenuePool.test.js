const { expect } = require("chai");
const { ethers } = require("hardhat");

/**
 * These tests exercise RevenuePool directly, constructed with plain
 * MockERC20 tokens standing in for the stablecoin and corner token — no
 * B20 factory/registry involved. This is deliberate: the pool's actual
 * money-movement logic (caps, oracle verification, fees, claims) doesn't
 * depend on how the tokens were minted, so testing it directly here is
 * both simpler and more targeted than going through the full onboarding
 * flow for every case. CornerFiRegistry.test.js covers the onboarding
 * flow itself, once, using MockB20Factory.
 */
describe("RevenuePool", function () {
  const SUPPLY_CAP = ethers.parseUnits("10000", 6);
  const INVESTOR_CAP = ethers.parseUnits("5000", 6);

  async function deployFixture() {
    const [admin, businessOwner, investor1, investor2, signer1, signer2, signer3, rogue] =
      await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const stableToken = await MockERC20.deploy("Mock USD", "mUSD", 6);
    const cornerToken = await MockERC20.deploy("Mock Corner", "mCORNER", 6);

    const RevenuePool = await ethers.getContractFactory("RevenuePool");
    const pool = await RevenuePool.deploy(
      admin.address,
      businessOwner.address,
      await cornerToken.getAddress(),
      await stableToken.getAddress(),
      "Test Corner",
      "coffee",
      "Testville",
      SUPPLY_CAP,
      INVESTOR_CAP
    );

    for (const investor of [investor1, investor2]) {
      await stableToken.mint(investor.address, ethers.parseUnits("100000", 6));
      await stableToken.connect(investor).approve(await pool.getAddress(), ethers.MaxUint256);
    }

    return { pool, stableToken, cornerToken, admin, businessOwner, investor1, investor2, signer1, signer2, signer3, rogue };
  }

  describe("invest()", function () {
    it("mints shares 1:1 and pulls the correct stablecoin amount", async function () {
      const { pool, stableToken, investor1 } = await deployFixture();
      const amount = ethers.parseUnits("100", 6);

      await expect(pool.connect(investor1).invest(amount))
        .to.emit(pool, "Invested")
        .withArgs(investor1.address, amount, amount);

      expect(await pool.shares(investor1.address)).to.equal(amount);
      expect(await pool.totalShares()).to.equal(amount);
      expect(await stableToken.balanceOf(await pool.getAddress())).to.equal(amount);
    });

    it("reverts once the per-investor cap is exceeded — enforced on-chain, not just by a backend check", async function () {
      const { pool, investor1 } = await deployFixture();
      await pool.connect(investor1).invest(INVESTOR_CAP);
      await expect(pool.connect(investor1).invest(1n)).to.be.revertedWithCustomError(pool, "InvestorCapExceeded");
    });

    it("reverts once the total supply cap is exceeded even across different investors", async function () {
      const { pool, investor1, investor2, stableToken } = await deployFixture();
      await pool.connect(investor1).invest(INVESTOR_CAP);
      await pool.connect(investor2).invest(INVESTOR_CAP);
      expect(await pool.totalShares()).to.equal(SUPPLY_CAP);

      const signers = await ethers.getSigners();
      const investor3 = signers[8];
      await stableToken.mint(investor3.address, ethers.parseUnits("1000", 6));
      await stableToken.connect(investor3).approve(await pool.getAddress(), ethers.MaxUint256);
      await expect(pool.connect(investor3).invest(1n)).to.be.revertedWithCustomError(pool, "SupplyCapExceeded");
    });

    it("reverts on zero amount", async function () {
      const { pool, investor1 } = await deployFixture();
      await expect(pool.connect(investor1).invest(0)).to.be.revertedWithCustomError(pool, "ZeroAmount");
    });
  });

  describe("multi-signer oracle (reportRevenueSigned)", function () {
    async function domainAndTypes(pool) {
      const network = await ethers.provider.getNetwork();
      return {
        domain: {
          name: "CornerFiRevenuePool",
          version: "1",
          chainId: network.chainId,
          verifyingContract: await pool.getAddress(),
        },
        types: {
          RevenueReport: [
            { name: "amount", type: "uint256" },
            { name: "memo", type: "bytes32" },
            { name: "timestamp", type: "uint256" },
            { name: "nonce", type: "uint256" },
          ],
        },
      };
    }

    it("accepts revenue once threshold valid signatures are collected, and distributes it pro-rata", async function () {
      const { pool, stableToken, businessOwner, investor1, investor2, admin, signer1, signer2, signer3 } =
        await deployFixture();

      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(investor2).invest(ethers.parseUnits("300", 6));

      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).addSigner(signer3.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("40", 6);
      const memo = ethers.encodeBytes32String("test-batch");
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 1;

      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const { domain, types } = await domainAndTypes(pool);
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      const sig2 = await signer2.signTypedData(domain, types, { amount, memo, timestamp, nonce });

      const tx = pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1, sig2]);
      await expect(tx).to.emit(pool, "RevenueVerified");

      expect(await pool.totalRevenueReported()).to.equal(amount);

      await pool.connect(investor1).claim();
      const bal1 = await stableToken.balanceOf(investor1.address);
      expect(bal1).to.equal(
        ethers.parseUnits("100000", 6) - ethers.parseUnits("100", 6) + ethers.parseUnits("10", 6)
      );
    });

    it("rejects a report with fewer than threshold valid signatures", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2, signer3 } =
        await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).addSigner(signer3.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("40", 6);
      const memo = ethers.encodeBytes32String("test-batch");
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 1;
      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const { domain, types } = await domainAndTypes(pool);
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });

      await expect(
        pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1])
      ).to.be.revertedWithCustomError(pool, "InsufficientValidSignatures");
    });

    it("rejects signatures from an unauthorized (rogue) signer — they simply don't count toward the threshold", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2, rogue } =
        await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("40", 6);
      const memo = ethers.encodeBytes32String("test-batch");
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 1;
      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const { domain, types } = await domainAndTypes(pool);
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      const rogueSig = await rogue.signTypedData(domain, types, { amount, memo, timestamp, nonce });

      await expect(
        pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1, rogueSig])
      ).to.be.revertedWithCustomError(pool, "InsufficientValidSignatures");
    });

    it("rejects a duplicate submission of the same signature counted twice", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2 } = await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("40", 6);
      const memo = ethers.encodeBytes32String("test-batch");
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 1;
      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const { domain, types } = await domainAndTypes(pool);
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });

      await expect(
        pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1, sig1])
      ).to.be.revertedWithCustomError(pool, "InsufficientValidSignatures");
    });

    it("rejects nonce reuse — the actual replay guard", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2 } = await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("40", 6);
      const memo = ethers.encodeBytes32String("test-batch");
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 1;
      await stableToken.mint(businessOwner.address, amount * 2n);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount * 2n);

      const { domain, types } = await domainAndTypes(pool);
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      const sig2 = await signer2.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      await pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1, sig2]);

      const sig1b = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      const sig2b = await signer2.signTypedData(domain, types, { amount, memo, timestamp, nonce });
      await expect(
        pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, nonce, [sig1b, sig2b])
      ).to.be.revertedWithCustomError(pool, "NonceAlreadyUsed");
    });
  });

  describe("platform fee", function () {
    it("takes zero fee when unconfigured", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2 } = await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).setThreshold(2);

      const amount = ethers.parseUnits("100", 6);
      const memo = ethers.encodeBytes32String("m");
      const timestamp = Math.floor(Date.now() / 1000);
      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const network = await ethers.provider.getNetwork();
      const domain = { name: "CornerFiRevenuePool", version: "1", chainId: network.chainId, verifyingContract: await pool.getAddress() };
      const types = { RevenueReport: [{ name: "amount", type: "uint256" }, { name: "memo", type: "bytes32" }, { name: "timestamp", type: "uint256" }, { name: "nonce", type: "uint256" }] };
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce: 1 });
      const sig2 = await signer2.signTypedData(domain, types, { amount, memo, timestamp, nonce: 1 });

      await pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, 1, [sig1, sig2]);
      expect(await pool.totalPlatformFeesCollected()).to.equal(0);
    });

    it("takes exactly the configured percentage when a fee recipient is set", async function () {
      const { pool, stableToken, businessOwner, investor1, admin, signer1, signer2 } = await deployFixture();
      const signers = await ethers.getSigners();
      const feeRecipient = signers[8];

      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));
      await pool.connect(admin).addSigner(signer1.address);
      await pool.connect(admin).addSigner(signer2.address);
      await pool.connect(admin).setThreshold(2);
      await pool.connect(admin).setFeeConfig(feeRecipient.address, 250);

      const amount = ethers.parseUnits("100", 6);
      const memo = ethers.encodeBytes32String("m");
      const timestamp = Math.floor(Date.now() / 1000);
      await stableToken.mint(businessOwner.address, amount);
      await stableToken.connect(businessOwner).approve(await pool.getAddress(), amount);

      const network = await ethers.provider.getNetwork();
      const domain = { name: "CornerFiRevenuePool", version: "1", chainId: network.chainId, verifyingContract: await pool.getAddress() };
      const types = { RevenueReport: [{ name: "amount", type: "uint256" }, { name: "memo", type: "bytes32" }, { name: "timestamp", type: "uint256" }, { name: "nonce", type: "uint256" }] };
      const sig1 = await signer1.signTypedData(domain, types, { amount, memo, timestamp, nonce: 1 });
      const sig2 = await signer2.signTypedData(domain, types, { amount, memo, timestamp, nonce: 1 });

      await pool.connect(businessOwner).reportRevenueSigned(amount, memo, timestamp, 1, [sig1, sig2]);

      expect(await pool.totalPlatformFeesCollected()).to.equal(ethers.parseUnits("2.5", 6));
      expect(await stableToken.balanceOf(feeRecipient.address)).to.equal(ethers.parseUnits("2.5", 6));
    });

    it("reverts if admin tries to set a fee above the 10% hard cap", async function () {
      const { pool, admin } = await deployFixture();
      const signers = await ethers.getSigners();
      const feeRecipient = signers[8];
      await expect(pool.connect(admin).setFeeConfig(feeRecipient.address, 1001)).to.be.revertedWithCustomError(
        pool,
        "FeeTooHigh"
      );
    });
  });

  describe("legacy emergency path", function () {
    it("works for admin while enabled, and is permanently disabled once switched off", async function () {
      const { pool, stableToken, admin, investor1 } = await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("100", 6));

      const amount = ethers.parseUnits("10", 6);
      await stableToken.mint(admin.address, amount * 2n);
      await stableToken.connect(admin).approve(await pool.getAddress(), amount * 2n);

      await pool.connect(admin).emergencyReportRevenue(amount, ethers.encodeBytes32String("m1"));
      expect(await pool.totalRevenueReported()).to.equal(amount);

      await expect(pool.connect(admin).disableLegacyReporting()).to.emit(pool, "LegacyReportingDisabledPermanently");

      await expect(
        pool.connect(admin).emergencyReportRevenue(amount, ethers.encodeBytes32String("m2"))
      ).to.be.revertedWithCustomError(pool, "LegacyReportingDisabled");
    });

    it("cannot be called by anyone other than admin", async function () {
      const { pool, stableToken, businessOwner } = await deployFixture();
      await stableToken.mint(businessOwner.address, ethers.parseUnits("10", 6));
      await expect(
        pool.connect(businessOwner).emergencyReportRevenue(ethers.parseUnits("10", 6), ethers.encodeBytes32String("m"))
      ).to.be.revertedWithCustomError(pool, "NotAdmin");
    });
  });

  describe("caps management", function () {
    it("admin can raise caps, cannot lower supply cap below what's already issued", async function () {
      const { pool, admin, investor1 } = await deployFixture();
      await pool.connect(investor1).invest(ethers.parseUnits("1000", 6));

      await expect(pool.connect(admin).setCaps(ethers.parseUnits("500", 6), INVESTOR_CAP)).to.be.revertedWithCustomError(
        pool,
        "CapBelowCurrentSupply"
      );

      await expect(pool.connect(admin).setCaps(ethers.parseUnits("20000", 6), INVESTOR_CAP))
        .to.emit(pool, "CapsUpdated")
        .withArgs(ethers.parseUnits("20000", 6), INVESTOR_CAP);
    });
  });

  describe("pausability", function () {
    it("blocks invest/claim while paused", async function () {
      const { pool, admin, investor1 } = await deployFixture();
      await pool.connect(admin).setPaused(true);
      await expect(pool.connect(investor1).invest(1)).to.be.revertedWithCustomError(pool, "PoolPaused");
      await expect(pool.connect(investor1).claim()).to.be.revertedWithCustomError(pool, "PoolPaused");
    });
  });
});
