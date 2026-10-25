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
    expect(await token.decimals()).to.equal(0n);
  });

  it("allows only the owner to mint and emits the mint audit event", async function () {
    const { token, owner, recipient, other } = await deployToken();
    const amount = 10n;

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
    const amount = 10n;
    const retired = 4n;

    await token.mint(recipient.address, amount, 7, 9250);

    await expect(token.connect(recipient).retire(retired))
      .to.emit(token, "CreditRetired")
      .withArgs(recipient.address, retired);

    expect(await token.balanceOf(recipient.address)).to.equal(amount - retired);
  });

  it("lets a holder retire credits delivered to its own wallet", async function () {
    const { token, owner, recipient } = await deployToken();

    await token.mint(owner.address, 10n, 7, 9250);
    await token.transfer(recipient.address, 6n);

    await expect(token.connect(recipient).retire(6n))
      .to.emit(token, "CreditRetired")
      .withArgs(recipient.address, 6n);

    expect(await token.balanceOf(recipient.address)).to.equal(0n);
    expect(await token.balanceOf(owner.address)).to.equal(4n);
    expect(await token.totalSupply()).to.equal(4n);
  });

  it("reverts when retiring more than the caller owns", async function () {
    const { token, recipient } = await deployToken();
    const amount = 2n;

    await token.mint(recipient.address, amount, 7, 9250);

    await expect(
      token.connect(recipient).retire(amount + 1n)
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
  });

  it("lets the owner retire custodied credits on behalf of a beneficiary", async function () {
    const { token, owner, recipient } = await deployToken();
    const amount = 10n;
    const retired = 4n;

    await token.mint(owner.address, amount, 7, 9250);

    await expect(token.retireFor(recipient.address, retired))
      .to.emit(token, "CreditRetired")
      .withArgs(recipient.address, retired);

    expect(await token.balanceOf(owner.address)).to.equal(amount - retired);
    expect(await token.balanceOf(recipient.address)).to.equal(0n);
  });

  it("allows only the owner to call retireFor", async function () {
    const { token, owner, recipient, other } = await deployToken();
    const amount = 5n;

    await token.mint(owner.address, amount, 7, 9250);

    await expect(
      token.connect(other).retireFor(recipient.address, amount)
    ).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  it("rejects retireFor with a zero beneficiary", async function () {
    const { token, owner } = await deployToken();
    const amount = 5n;

    await token.mint(owner.address, amount, 7, 9250);

    await expect(
      token.retireFor(ethers.ZeroAddress, amount)
    ).to.be.revertedWith("beneficiary is zero address");
  });

  it("reverts retireFor when the owner holds too few credits", async function () {
    const { token, owner, recipient } = await deployToken();
    const amount = 2n;

    await token.mint(owner.address, amount, 7, 9250);

    await expect(
      token.retireFor(recipient.address, amount + 1n)
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
  });
});
