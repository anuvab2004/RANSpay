import { expect } from "chai";
import { ethers } from "hardhat";

describe("AccessManager", function () {
  it("should assign admin and pauser roles to deployer and enforce role checks", async function () {
    const [admin, arbiter, pauser, outsider] = await ethers.getSigners();
    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);

    expect(await accessManager.isAdmin(admin.address)).to.equal(true);
    expect(await accessManager.isPauser(admin.address)).to.equal(true);
    expect(await accessManager.isArbiter(arbiter.address)).to.equal(false);

    const ARBITER_ROLE = await accessManager.ARBITER_ROLE();
    const PAUSER_ROLE = await accessManager.PAUSER_ROLE();

    await accessManager.grantRole(ARBITER_ROLE, arbiter.address);
    await accessManager.grantRole(PAUSER_ROLE, pauser.address);

    expect(await accessManager.isArbiter(arbiter.address)).to.equal(true);
    expect(await accessManager.isPauser(pauser.address)).to.equal(true);

    await expect(
      accessManager.connect(outsider).grantRole(ARBITER_ROLE, outsider.address)
    ).to.be.reverted;
  });

  it("should allow pauser to pause/unpause and reject unauthorized callers", async function () {
    const [admin, outsider] = await ethers.getSigners();
    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);

    await expect(accessManager.connect(outsider).pause()).to.be.reverted;

    await accessManager.pause();
    expect(await accessManager.paused()).to.equal(true);

    await accessManager.unpause();
    expect(await accessManager.paused()).to.equal(false);
  });

  it("should reject zero address as initial admin", async function () {
    const AccessManager = await ethers.getContractFactory("AccessManager");
    await expect(AccessManager.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      AccessManager,
      "ZeroAddressNotAllowed"
    );
  });
});
