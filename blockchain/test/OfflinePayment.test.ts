import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

describe("OfflinePayment", function () {
  const TYPES = {
    PaymentAuthorization: [
      { name: "payer", type: "address" },
      { name: "payee", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "requestId", type: "bytes32" },
      { name: "issuedAt", type: "uint64" },
      { name: "expiresAt", type: "uint64" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ],
  };

  async function deployFixture() {
    const [admin, payer, payeeA, payeeB, relayer] = await ethers.getSigners();
    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);

    const OfflinePayment = await ethers.getContractFactory("OfflinePayment");
    const offline = await OfflinePayment.deploy(await accessManager.getAddress());
    const contractAddr = await offline.getAddress();
    const chainId = (await ethers.provider.getNetwork()).chainId;

    const domain = {
      name: "P2POfflinePayment",
      version: "1",
      chainId,
      verifyingContract: contractAddr,
    };

    return { admin, payer, payeeA, payeeB, relayer, accessManager, offline, contractAddr, chainId, domain };
  }

  it("should deposit collateral and enforce time-locked withdrawals", async function () {
    const { payer, offline } = await deployFixture();
    const depositAmount = ethers.parseEther("2.0");

    await expect(offline.connect(payer).depositCollateral({ value: depositAmount }))
      .to.emit(offline, "CollateralDeposited")
      .withArgs(payer.address, depositAmount, depositAmount);

    expect(await offline.availableCollateral(payer.address)).to.equal(depositAmount);

    const withdrawAmount = ethers.parseEther("0.5");
    await offline.connect(payer).requestCollateralWithdrawal(withdrawAmount);
    expect(await offline.availableCollateral(payer.address)).to.equal(ethers.parseEther("1.5"));

    await expect(
      offline.connect(payer).finalizeCollateralWithdrawal()
    ).to.be.revertedWithCustomError(offline, "WithdrawalLocked");

    await time.increase(15 * 60 + 1);
    await expect(offline.connect(payer).finalizeCollateralWithdrawal())
      .to.emit(offline, "CollateralWithdrawn")
      .withArgs(payer.address, withdrawAmount);
  });

  it("should settle a valid EIP-712 offline authorization and allow payee withdrawal", async function () {
    const { payer, payeeA, relayer, offline, contractAddr, chainId, domain } = await deployFixture();
    await offline.connect(payer).depositCollateral({ value: ethers.parseEther("1.0") });

    const now = await time.latest();
    const auth = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.4"),
      nonce: 1n,
      requestId: ethers.id("req-1"),
      issuedAt: BigInt(now),
      expiresAt: BigInt(now + 3600),
      chainId,
      verifyingContract: contractAddr,
    };

    const sig = await payer.signTypedData(domain, TYPES, auth);
    await expect(offline.connect(relayer).settlePayment(auth, sig))
      .to.emit(offline, "OfflinePaymentSettled")
      .withArgs(payer.address, payeeA.address, 1n, auth.requestId, auth.amount, relayer.address);

    expect(await offline.isNonceRedeemed(payer.address, 1n)).to.equal(true);
    expect(await offline.availableCollateral(payer.address)).to.equal(ethers.parseEther("0.6"));
    expect(await offline.withdrawableBalance(payeeA.address)).to.equal(auth.amount);

    await offline.connect(payeeA).withdraw();
    expect(await offline.withdrawableBalance(payeeA.address)).to.equal(0n);
  });

  it("should support scoped offline session signers with cap, expiry, and revocation", async function () {
    const { payer, payeeA, relayer, offline, contractAddr, chainId, domain } = await deployFixture();
    await offline.connect(payer).depositCollateral({ value: ethers.parseEther("2.0") });

    const sessionWallet = ethers.Wallet.createRandom();
    const now = await time.latest();
    const cap = ethers.parseEther("0.5");

    await offline
      .connect(payer)
      .authorizeSessionSigner(sessionWallet.address, cap, BigInt(now + 3600));

    const auth1 = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.3"),
      nonce: 10n,
      requestId: ethers.id("req-s1"),
      issuedAt: BigInt(now),
      expiresAt: BigInt(now + 1800),
      chainId,
      verifyingContract: contractAddr,
    };
    const sig1 = await sessionWallet.signTypedData(domain, TYPES, auth1);
    await expect(offline.connect(relayer).settlePayment(auth1, sig1)).to.emit(
      offline,
      "OfflinePaymentSettled"
    );

    // Exceeding session cap (0.3 + 0.3 > 0.5) must fail
    const auth2 = { ...auth1, nonce: 11n, requestId: ethers.id("req-s2") };
    const sig2 = await sessionWallet.signTypedData(domain, TYPES, auth2);
    await expect(offline.connect(relayer).settlePayment(auth2, sig2)).to.be.revertedWithCustomError(
      offline,
      "AuthorizationRejected"
    );

    // Revoking session signer blocks even within-cap authorizations
    await offline.connect(payer).revokeSessionSigner(sessionWallet.address);
    const auth3 = { ...auth1, amount: ethers.parseEther("0.1"), nonce: 12n };
    const sig3 = await sessionWallet.signTypedData(domain, TYPES, auth3);
    await expect(offline.connect(relayer).settlePayment(auth3, sig3)).to.be.revertedWithCustomError(
      offline,
      "AuthorizationRejected"
    );
  });

  it("should prevent replay, tampering, expiry, wrong chain, and conflicting double-settlement", async function () {
    const { payer, payeeA, payeeB, relayer, offline, contractAddr, chainId, domain } =
      await deployFixture();
    await offline.connect(payer).depositCollateral({ value: ethers.parseEther("1.0") });
    await offline.connect(payer).configureSpendingLimit(ethers.parseEther("0.9"), 0n);

    const now = await time.latest();
    const baseAuth = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.8"),
      nonce: 100n,
      requestId: ethers.id("req-conflict-1"),
      issuedAt: BigInt(now),
      expiresAt: BigInt(now + 3600),
      chainId,
      verifyingContract: contractAddr,
    };
    const sigA = await payer.signTypedData(domain, TYPES, baseAuth);

    // Tampered amount rejected
    await expect(
      offline.connect(relayer).settlePayment({ ...baseAuth, amount: ethers.parseEther("0.85") }, sigA)
    ).to.be.revertedWithCustomError(offline, "AuthorizationRejected");

    // Tampered recipient rejected
    await expect(
      offline.connect(relayer).settlePayment({ ...baseAuth, payee: payeeB.address }, sigA)
    ).to.be.revertedWithCustomError(offline, "AuthorizationRejected");

    // Wrong chainId rejected
    await expect(
      offline.connect(relayer).settlePayment({ ...baseAuth, chainId: 11155111n }, sigA)
    ).to.be.revertedWithCustomError(offline, "AuthorizationRejected");

    // First 0.8 ETH settlement succeeds
    await offline.connect(relayer).settlePayment(baseAuth, sigA);

    // Replay of exact same nonce rejected
    await expect(offline.connect(relayer).settlePayment(baseAuth, sigA)).to.be.revertedWithCustomError(
      offline,
      "AuthorizationRejected"
    );

    // Conflicting second 0.8 ETH offline authorization to payeeB fails due to insufficient remaining collateral (0.2 ETH left)
    const conflictAuth = {
      ...baseAuth,
      payee: payeeB.address,
      nonce: 101n,
      requestId: ethers.id("req-conflict-2"),
    };
    const sigB = await payer.signTypedData(domain, TYPES, conflictAuth);
    await expect(offline.connect(relayer).settlePayment(conflictAuth, sigB)).to.be.revertedWithCustomError(
      offline,
      "AuthorizationRejected"
    );
  });

  it("should settle valid items in a batch while rejecting invalid items gracefully", async function () {
    const { payer, payeeA, payeeB, relayer, offline, contractAddr, chainId, domain } =
      await deployFixture();
    await offline.connect(payer).depositCollateral({ value: ethers.parseEther("1.0") });

    const now = await time.latest();
    const valid1 = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.3"),
      nonce: 1n,
      requestId: ethers.id("b1"),
      issuedAt: BigInt(now),
      expiresAt: BigInt(now + 3600),
      chainId,
      verifyingContract: contractAddr,
    };
    const expired = {
      ...valid1,
      nonce: 2n,
      requestId: ethers.id("b2"),
      issuedAt: BigInt(now - 100),
      expiresAt: BigInt(now - 10),
    };
    const valid2 = {
      ...valid1,
      payee: payeeB.address,
      amount: ethers.parseEther("0.4"),
      nonce: 3n,
      requestId: ethers.id("b3"),
    };

    const sig1 = await payer.signTypedData(domain, TYPES, valid1);
    const sigExpired = await payer.signTypedData(domain, TYPES, expired);
    const sig2 = await payer.signTypedData(domain, TYPES, valid2);

    await expect(
      offline.connect(relayer).settleBatch([valid1, expired, valid2], [sig1, sigExpired, sig2])
    )
      .to.emit(offline, "OfflinePaymentRejected")
      .withArgs(payer.address, 2n, 3); // REASON_EXPIRED = 3

    expect(await offline.availableCollateral(payer.address)).to.equal(ethers.parseEther("0.3"));
    expect(await offline.withdrawableBalance(payeeA.address)).to.equal(ethers.parseEther("0.3"));
    expect(await offline.withdrawableBalance(payeeB.address)).to.equal(ethers.parseEther("0.4"));
  });
});
