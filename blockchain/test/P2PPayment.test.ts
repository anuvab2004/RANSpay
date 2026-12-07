import { expect } from "chai";
import { ethers } from "hardhat";

describe("P2PPayment", function () {
  async function deployFixture() {
    const [admin, sender, recipient, other] = await ethers.getSigners();
    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);

    const P2PPayment = await ethers.getContractFactory("P2PPayment");
    const p2p = await P2PPayment.deploy(await accessManager.getAddress());

    return { admin, sender, recipient, other, accessManager, p2p };
  }

  it("should execute direct payment and allow pull-payment withdrawal", async function () {
    const { sender, recipient, p2p } = await deployFixture();
    const amount = ethers.parseEther("1.5");

    await expect(p2p.connect(sender).sendDirectPayment(recipient.address, { value: amount }))
      .to.emit(p2p, "PaymentSent")
      .withArgs(1n, sender.address, recipient.address, amount, (v: bigint) => v > 0n);

    expect(await p2p.withdrawableBalance(recipient.address)).to.equal(amount);
    expect(await p2p.totalPayments()).to.equal(1n);

    const before = await ethers.provider.getBalance(recipient.address);
    const tx = await p2p.connect(recipient).withdraw();
    const receipt = await tx.wait();
    const gasCost = receipt!.gasUsed * receipt!.gasPrice;
    const after = await ethers.provider.getBalance(recipient.address);

    expect(after + gasCost - before).to.equal(amount);
    expect(await p2p.withdrawableBalance(recipient.address)).to.equal(0n);
  });

  it("should reject invalid recipient, self-payment, zero amount, and empty withdraw", async function () {
    const { sender, other, p2p } = await deployFixture();
    const amount = ethers.parseEther("0.1");

    await expect(
      p2p.connect(sender).sendDirectPayment(ethers.ZeroAddress, { value: amount })
    ).to.be.revertedWithCustomError(p2p, "InvalidRecipient");

    await expect(
      p2p.connect(sender).sendDirectPayment(sender.address, { value: amount })
    ).to.be.revertedWithCustomError(p2p, "SelfPaymentNotAllowed");

    await expect(
      p2p.connect(sender).sendDirectPayment(other.address, { value: 0 })
    ).to.be.revertedWithCustomError(p2p, "ZeroAmount");

    await expect(p2p.connect(other).withdraw()).to.be.revertedWithCustomError(
      p2p,
      "NothingToWithdraw"
    );
  });

  it("should block new payments when paused while still allowing withdrawals", async function () {
    const { admin, sender, recipient, accessManager, p2p } = await deployFixture();
    const amount = ethers.parseEther("0.5");

    await p2p.connect(sender).sendDirectPayment(recipient.address, { value: amount });
    await accessManager.connect(admin).pause();

    await expect(
      p2p.connect(sender).sendDirectPayment(recipient.address, { value: amount })
    ).to.be.revertedWithCustomError(p2p, "SystemPaused");

    // Existing recipient funds remain withdrawable even during pause
    await expect(p2p.connect(recipient).withdraw()).to.emit(p2p, "Withdrawn");
  });

  it("should prevent reentrancy attacks on withdraw()", async function () {
    const { sender, p2p } = await deployFixture();
    const Attacker = await ethers.getContractFactory("ReentrantAttacker");
    const attacker = await Attacker.deploy(await p2p.getAddress(), ethers.ZeroAddress);

    const amount = ethers.parseEther("1.0");
    await p2p.connect(sender).sendDirectPayment(await attacker.getAddress(), { value: amount });

    // Attacker's receive() attempts to re-enter withdraw(); ReentrancyGuard + CEI reverts
    await expect(attacker.attackP2PWithdraw()).to.be.revertedWithCustomError(
      p2p,
      "EthTransferFailed"
    );
  });
});
