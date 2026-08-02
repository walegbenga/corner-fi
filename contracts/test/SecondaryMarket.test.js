const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SecondaryMarket", function () {
  async function deployFixture() {
    const [owner, seller, buyer, feeRecipient] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const cornerToken = await MockERC20.deploy("Mock Corner", "mCORNER", 6);
    const stableToken = await MockERC20.deploy("Mock USD", "mUSD", 6);

    const SecondaryMarket = await ethers.getContractFactory("SecondaryMarket");
    const market = await SecondaryMarket.deploy(owner.address);

    // Seller holds corner-token shares to list
    await cornerToken.mint(seller.address, ethers.parseUnits("1000", 6));
    await cornerToken.connect(seller).approve(await market.getAddress(), ethers.MaxUint256);

    // Buyer holds stablecoin to pay
    await stableToken.mint(buyer.address, ethers.parseUnits("10000", 6));
    await stableToken.connect(buyer).approve(await market.getAddress(), ethers.MaxUint256);

    return { market, cornerToken, stableToken, owner, seller, buyer, feeRecipient };
  }

  it("escrows the seller's tokens immediately on list()", async function () {
    const { market, cornerToken, seller } = await deployFixture();
    const amount = ethers.parseUnits("100", 6);
    const price = ethers.parseUnits("1", 6);

    await market.connect(seller).list(await cornerToken.getAddress(), await cornerToken.getAddress(), amount, price);

    expect(await cornerToken.balanceOf(await market.getAddress())).to.equal(amount);
    expect(await cornerToken.balanceOf(seller.address)).to.equal(ethers.parseUnits("900", 6));
  });

  it("buy() pays the seller and delivers the tokens, no fee by default", async function () {
    const { market, cornerToken, stableToken, seller, buyer } = await deployFixture();
    const amount = ethers.parseUnits("100", 6);
    const price = ethers.parseUnits("2", 6); // $2/share -> $200 total

    await market.connect(seller).list(await cornerToken.getAddress(), await stableToken.getAddress(), amount, price);
    await market.connect(buyer).buy(1);

    expect(await cornerToken.balanceOf(buyer.address)).to.equal(amount);
    expect(await stableToken.balanceOf(seller.address)).to.equal(ethers.parseUnits("200", 6));
  });

  it("takes exactly the configured fee out of the buyer's payment when set", async function () {
    const { market, cornerToken, stableToken, owner, seller, buyer, feeRecipient } = await deployFixture();
    const amount = ethers.parseUnits("100", 6);
    const price = ethers.parseUnits("2", 6); // $200 total, 1.5% fee = $3

    await market.connect(owner).setFeeConfig(feeRecipient.address, 150);
    await market.connect(seller).list(await cornerToken.getAddress(), await stableToken.getAddress(), amount, price);
    await market.connect(buyer).buy(1);

    expect(await stableToken.balanceOf(feeRecipient.address)).to.equal(ethers.parseUnits("3", 6));
    expect(await stableToken.balanceOf(seller.address)).to.equal(ethers.parseUnits("197", 6));
  });

  it("reverts if a non-owner tries to set the fee config", async function () {
    const { market, seller, feeRecipient } = await deployFixture();
    await expect(market.connect(seller).setFeeConfig(feeRecipient.address, 100)).to.be.reverted;
  });

  it("reverts fee config above the 5% hard cap", async function () {
    const { market, owner, feeRecipient } = await deployFixture();
    await expect(market.connect(owner).setFeeConfig(feeRecipient.address, 501)).to.be.revertedWithCustomError(
      market,
      "FeeTooHigh"
    );
  });

  it("lets the seller cancel and reclaim escrowed tokens", async function () {
    const { market, cornerToken, seller } = await deployFixture();
    const amount = ethers.parseUnits("100", 6);
    await market.connect(seller).list(await cornerToken.getAddress(), await cornerToken.getAddress(), amount, 1);

    await market.connect(seller).cancel(1);
    expect(await cornerToken.balanceOf(seller.address)).to.equal(ethers.parseUnits("1000", 6));
  });

  it("prevents buying a listing that's already filled or cancelled", async function () {
    const { market, cornerToken, stableToken, seller, buyer } = await deployFixture();
    await market.connect(seller).list(await cornerToken.getAddress(), await stableToken.getAddress(), 10, 1);
    await market.connect(seller).cancel(1);
    await expect(market.connect(buyer).buy(1)).to.be.revertedWithCustomError(market, "ListingNotOpen");
  });
});
