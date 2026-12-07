import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

describe("Escrow", function () {
  const GRACE_PERIOD = 7 * 24 * 3600; // 7 days

  async function deployFixture() {
    const [admin, payer, payee, arbiter, outsider] = await ethers.getSigners();
    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);

    const ARBITER_ROLE = await accessManager.ARBITER_ROLE();
    await accessManager.grantRole(ARBITER_ROLE, arbiter.address);

    const Escrow = await ethers.getContractFactory("Escrow");
    const escrow = await Escrow.deploy(await accessManager.getAddress(), GRACE_PERIOD);

    const now = await time.latest();
    const deadline = BigInt(now + 3600);
    const termsHash = ethers.keccak256(ethers.toUtf8Bytes("Deliver milestone 1"));

    return { admin, payer, payee, arbiter, outsider, accessManager, escrow, deadline, termsHash };
  }

  it("should complete the full escrow lifecycle: create -> fund -> deliver -> release -> withdraw", async function () {
    const { payer, payee, arbiter, escrow, deadline, termsHash } = await deployFixture();
    const amount = ethers.parseEther("2.0");

    await expect(
      escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash)
    )
      .to.emit(escrow, "EscrowCreated")
      .withArgs(1n, payer.address, payee.address, arbiter.address, deadline, termsHash);

    await expect(escrow.connect(payer).fundEscrow(1n, { value: amount }))
      .to.emit(escrow, "EscrowFunded")
      .withArgs(1n, payer.address, amount);

    await expect(escrow.connect(payee).markDelivered(1n)).to.emit(escrow, "DeliveryMarked");

    await expect(escrow.connect(payer).releaseFunds(1n))
      .to.emit(escrow, "EscrowReleased")
      .withArgs(1n, payee.address, amount);

    const agreement = await escrow.getEscrow(1n);
    expect(agreement.delivered).to.equal(true);
    expect(agreement.state).to.equal(2n); // RELEASED

    expect(await escrow.withdrawableBalance(payee.address)).to.equal(amount);
    await expect(escrow.connect(payee).withdraw())
      .to.emit(escrow, "Withdrawn")
      .withArgs(payee.address, amount);
  });

  it("should allow cancellation before funding and reject cancellation after funding", async function () {
    const { payer, payee, arbiter, escrow, deadline, termsHash } = await deployFixture();

    await escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash);
    await expect(escrow.connect(payer).cancelEscrow(1n))
      .to.emit(escrow, "EscrowCancelled")
      .withArgs(1n, payer.address);

    await escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash);
    await escrow.connect(payer).fundEscrow(2n, { value: ethers.parseEther("1.0") });
    await expect(escrow.connect(payer).cancelEscrow(2n)).to.be.revertedWithCustomError(
      escrow,
      "InvalidState"
    );
  });

  it("should handle disputes and enforce arbiter-only resolution", async function () {
    const { payer, payee, arbiter, outsider, escrow, deadline, termsHash } = await deployFixture();
    const amount = ethers.parseEther("1.0");

    await escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash);
    await escrow.connect(payer).fundEscrow(1n, { value: amount });

    await expect(escrow.connect(outsider).raiseDispute(1n)).to.be.revertedWithCustomError(
      escrow,
      "UnauthorizedCaller"
    );

    await expect(escrow.connect(payee).raiseDispute(1n)).to.emit(escrow, "EscrowDisputed");

    await expect(escrow.connect(outsider).resolveDispute(1n, true)).to.be.revertedWithCustomError(
      escrow,
      "UnauthorizedCaller"
    );
    await expect(escrow.connect(payer).resolveDispute(1n, false)).to.be.revertedWithCustomError(
      escrow,
      "UnauthorizedCaller"
    );

    await expect(escrow.connect(arbiter).resolveDispute(1n, false))
      .to.emit(escrow, "DisputeResolved")
      .withArgs(1n, arbiter.address, false, amount);

    expect(await escrow.withdrawableBalance(payer.address)).to.equal(amount);
  });

  it("should enforce deadline refunds and prevent double or post-release refunds", async function () {
    const { payer, payee, arbiter, escrow, deadline, termsHash } = await deployFixture();
    const amount = ethers.parseEther("1.0");

    await escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash);
    await escrow.connect(payer).fundEscrow(1n, { value: amount });

    // Before deadline: refund rejected
    await expect(escrow.connect(payer).claimRefund(1n)).to.be.revertedWithCustomError(
      escrow,
      "RefundNotYetEligible"
    );

    await time.increaseTo(deadline + 1n);

    await expect(escrow.connect(payer).claimRefund(1n))
      .to.emit(escrow, "EscrowRefunded")
      .withArgs(1n, payer.address, amount);

    // Second refund rejected
    await expect(escrow.connect(payer).claimRefund(1n)).to.be.revertedWithCustomError(
      escrow,
      "InvalidState"
    );
  });

  it("should allow payer to reclaim expired disputed escrow after grace period", async function () {
    const { payer, payee, arbiter, escrow, deadline, termsHash } = await deployFixture();
    const amount = ethers.parseEther("1.0");

    await escrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, termsHash);
    await escrow.connect(payer).fundEscrow(1n, { value: amount });
    await escrow.connect(payer).raiseDispute(1n);

    await time.increaseTo(deadline + 1n);
    await expect(escrow.connect(payer).claimRefund(1n)).to.be.revertedWithCustomError(
      escrow,
      "RefundNotYetEligible"
    );

    await time.increaseTo(deadline + BigInt(GRACE_PERIOD) + 1n);
    await expect(escrow.connect(payer).claimRefund(1n)).to.emit(escrow, "EscrowRefunded");
  });

  it("should prevent reentrancy on Escrow withdraw()", async function () {
    const { payer, arbiter, escrow, deadline, termsHash } = await deployFixture();
    const Attacker = await ethers.getContractFactory("ReentrantAttacker");
    const attacker = await Attacker.deploy(ethers.ZeroAddress, await escrow.getAddress());

    const amount = ethers.parseEther("1.0");
    await escrow
      .connect(payer)
      .createEscrow(await attacker.getAddress(), arbiter.address, deadline, termsHash);
    await escrow.connect(payer).fundEscrow(1n, { value: amount });
    await escrow.connect(payer).releaseFunds(1n);

    await expect(attacker.attackEscrowWithdraw()).to.be.revertedWithCustomError(
      escrow,
      "EthTransferFailed"
    );
  });
});
