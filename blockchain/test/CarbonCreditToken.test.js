const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CarbonCreditToken", function () {
  async function deployToken() {
    const [owner, recipient, other] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("CarbonCreditToken");
    const token = await Token.deploy();
    await token.waitForDeployment();
    return { token, owner, recipient, other };
  }

  it("sets the CCT token metadata", async function () {
    const { token } = await deployToken();

    expect(await token.name()).to.equal("Carbon Credit Token");
    expect(await token.symbol()).to.equal("CCT");
  });

  it("allows only the owner to mint and emits the mint audit event", async function () {
    const { token, owner, recipient, other } = await deployToken();
    const amount = ethers.parseUnits("10", 18);

    await expect(
      token.connect(other).mint(recipient.address, amount, 7, 9250)
    ).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");

    await expect(token.mint(recipient.address, amount, 7, 9250))
      .to.emit(token, "CreditMinted")
      .withArgs(recipient.address, amount, 7, 9250);

    expect(await token.owner()).to.equal(owner.address);
    expect(await token.balanceOf(recipient.address)).to.equal(amount);
  });

  it("retires the caller's credits", async function () {
    const { token, recipient } = await deployToken();
    const amount = ethers.parseUnits("10", 18);
    const retired = ethers.parseUnits("4", 18);

    await token.mint(recipient.address, amount, 7, 9250);

    await expect(token.connect(recipient).retire(retired))
      .to.emit(token, "CreditRetired")
      .withArgs(recipient.address, retired);

    expect(await token.balanceOf(recipient.address)).to.equal(amount - retired);
  });

  it("reverts when retiring more than the caller owns", async function () {
    const { token, recipient } = await deployToken();
    const amount = ethers.parseUnits("2", 18);

    await token.mint(recipient.address, amount, 7, 9250);

    await expect(
      token.connect(recipient).retire(amount + 1n)
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
  });
});
