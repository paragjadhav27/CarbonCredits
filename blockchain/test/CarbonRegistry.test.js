const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CarbonRegistry", function () {
  async function deployRegistry() {
    const [owner, trader, actor, other] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("CarbonRegistry");
    const registry = await Registry.deploy();
    await registry.waitForDeployment();
    return { registry, owner, trader, actor, other };
  }

  it("records project verification data and emits the event", async function () {
    const { registry, other } = await deployRegistry();

    await expect(
      registry.connect(other).recordProjectVerification(12, 8750, "GEDI")
    ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");

    await expect(registry.recordProjectVerification(12, 8750, "GEDI"))
      .to.emit(registry, "ProjectVerified")
      .withArgs(12, 8750, "GEDI");

    expect(await registry.projectVerificationCount()).to.equal(1);
    const record = await registry.projectVerifications(1);
    expect(record.projectId).to.equal(12);
    expect(record.pactScoreBps).to.equal(8750);
    expect(record.dataSource).to.equal("GEDI");
  });

  it("records trade data and emits the event", async function () {
    const { registry, trader, other } = await deployRegistry();

    await expect(
      registry.connect(other).recordTrade(21, trader.address, "BUY", 100, 2500000000000000n)
    ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");

    await expect(
      registry.recordTrade(21, trader.address, "BUY", 100, 2500000000000000n)
    )
      .to.emit(registry, "TradeRecorded")
      .withArgs(21, trader.address, "BUY", 100, 2500000000000000n);

    expect(await registry.tradeRecordCount()).to.equal(1);
    const record = await registry.tradeRecords(1);
    expect(record.tradeId).to.equal(21);
    expect(record.trader).to.equal(trader.address);
    expect(record.tradeType).to.equal("BUY");
    expect(record.amount).to.equal(100);
    expect(record.priceWei).to.equal(2500000000000000n);
  });

  it("records lease milestones and emits the event", async function () {
    const { registry, actor, other } = await deployRegistry();

    await expect(
      registry.connect(other).recordLeaseMilestone(33, "DRAFT", actor.address)
    ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");

    await expect(
      registry.recordLeaseMilestone(33, "PAID", actor.address)
    )
      .to.emit(registry, "LeaseMilestone")
      .withArgs(33, "PAID", actor.address);

    expect(await registry.leaseMilestoneCount()).to.equal(1);
    const record = await registry.leaseMilestones(1);
    expect(record.contractId).to.equal(33);
    expect(record.milestone).to.equal("PAID");
    expect(record.actor).to.equal(actor.address);
  });
});
