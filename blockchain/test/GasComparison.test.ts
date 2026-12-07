import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import * as fs from "fs";
import * as path from "path";

describe("Phase 5: Gas Comparison & Batch Settlement Benchmarks", function () {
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

  it("should measure baseline vs optimized contracts and batch sizes 1, 5, 10, 20, 50", async function () {
    const [admin, payer, payee, arbiter, relayer] = await ethers.getSigners();

    const AccessManager = await ethers.getContractFactory("AccessManager");
    const accessManager = await AccessManager.deploy(admin.address);
    const amAddr = await accessManager.getAddress();
    await accessManager.grantRole(await accessManager.ARBITER_ROLE(), arbiter.address);

    // 1. P2PPayment Baseline vs Optimized
    const BaseP2P = await ethers.getContractFactory("BaselineP2PPayment");
    const baseP2P = await BaseP2P.deploy(amAddr);
    const OptP2P = await ethers.getContractFactory("P2PPayment");
    const optP2P = await OptP2P.deploy(amAddr);

    const amt = ethers.parseEther("0.1");
    const baseP2PTx = await (
      await baseP2P.connect(payer).sendDirectPayment(payee.address, { value: amt })
    ).wait();
    const optP2PTx = await (
      await optP2P.connect(payer).sendDirectPayment(payee.address, { value: amt })
    ).wait();

    // 2. Escrow Baseline vs Optimized
    const BaseEscrow = await ethers.getContractFactory("BaselineEscrow");
    const baseEscrow = await BaseEscrow.deploy(amAddr, 7 * 24 * 3600);
    const OptEscrow = await ethers.getContractFactory("Escrow");
    const optEscrow = await OptEscrow.deploy(amAddr, 7 * 24 * 3600);

    const now = await time.latest();
    const deadline = BigInt(now + 3600);
    const terms = ethers.id("Benchmark terms");

    const baseCreate = await (
      await baseEscrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, terms)
    ).wait();
    const optCreate = await (
      await optEscrow.connect(payer).createEscrow(payee.address, arbiter.address, deadline, terms)
    ).wait();

    const baseFund = await (await baseEscrow.connect(payer).fundEscrow(1, { value: amt })).wait();
    const optFund = await (await optEscrow.connect(payer).fundEscrow(1, { value: amt })).wait();

    const baseRel = await (await baseEscrow.connect(payer).releaseFunds(1)).wait();
    const optRel = await (await optEscrow.connect(payer).releaseFunds(1)).wait();

    // 3. OfflinePayment Baseline vs Optimized + Batch Sizes
    const BaseOffline = await ethers.getContractFactory("BaselineOfflinePayment");
    const baseOffline = await BaseOffline.deploy(amAddr);
    const OptOffline = await ethers.getContractFactory("OfflinePayment");
    const optOffline = await OptOffline.deploy(amAddr);

    await baseOffline.connect(payer).depositCollateral({ value: ethers.parseEther("10") });
    await optOffline.connect(payer).depositCollateral({ value: ethers.parseEther("50") });

    const chainId = (await ethers.provider.getNetwork()).chainId;
    const baseDomain = {
      name: "P2POfflinePayment",
      version: "1",
      chainId,
      verifyingContract: await baseOffline.getAddress(),
    };
    const optDomain = {
      name: "P2POfflinePayment",
      version: "1",
      chainId,
      verifyingContract: await optOffline.getAddress(),
    };

    const singleAuthBase = {
      payer: payer.address,
      payee: payee.address,
      amount: ethers.parseEther("0.01"),
      nonce: 1n,
      requestId: ethers.id("base-1"),
      issuedAt: BigInt(now),
      expiresAt: BigInt(now + 7200),
      chainId,
      verifyingContract: await baseOffline.getAddress(),
    };
    const sigBase = await payer.signTypedData(baseDomain, TYPES, singleAuthBase);
    const baseSettleTx = await (
      await baseOffline.connect(relayer).settlePayment(singleAuthBase, sigBase)
    ).wait();

    const singleAuthOpt = {
      ...singleAuthBase,
      nonce: 1n,
      requestId: ethers.id("opt-1"),
      verifyingContract: await optOffline.getAddress(),
    };
    const sigOpt = await payer.signTypedData(optDomain, TYPES, singleAuthOpt);
    const optSettleTx = await (
      await optOffline.connect(relayer).settlePayment(singleAuthOpt, sigOpt)
    ).wait();

    const individualOptGas = Number(optSettleTx!.gasUsed);
    const batchSizes = [1, 5, 10, 20, 50];
    const batchResults = [];
    let nextNonce = 100n;

    for (const size of batchSizes) {
      const auths = [];
      const sigs = [];
      for (let i = 0; i < size; i++) {
        nextNonce += 1n;
        const a = {
          payer: payer.address,
          payee: payee.address,
          amount: ethers.parseEther("0.005"),
          nonce: nextNonce,
          requestId: ethers.id(`batch-${size}-${i}`),
          issuedAt: BigInt(now),
          expiresAt: BigInt(now + 7200),
          chainId,
          verifyingContract: await optOffline.getAddress(),
        };
        auths.push(a);
        sigs.push(await payer.signTypedData(optDomain, TYPES, a));
      }

      const tx = await (await optOffline.connect(relayer).settleBatch(auths, sigs)).wait();
      const totalGas = Number(tx!.gasUsed);
      const avgGas = Math.round(totalGas / size);
      const savingsPct = Number(
        (((individualOptGas - avgGas) / individualOptGas) * 100).toFixed(2)
      );
      batchResults.push({
        batchSize: size,
        totalGas,
        avgGasPerPayment: avgGas,
        savingsVsIndividualPct: savingsPct,
      });
    }

    const pct = (base: bigint, opt: bigint) =>
      Number((((Number(base) - Number(opt)) / Number(base)) * 100).toFixed(2));

    const contractComparisons = [
      {
        operation: "P2P Direct Payment",
        baselineGas: Number(baseP2PTx!.gasUsed),
        optimizedGas: Number(optP2PTx!.gasUsed),
        savingsPct: pct(baseP2PTx!.gasUsed, optP2PTx!.gasUsed),
      },
      {
        operation: "Escrow Create",
        baselineGas: Number(baseCreate!.gasUsed),
        optimizedGas: Number(optCreate!.gasUsed),
        savingsPct: pct(baseCreate!.gasUsed, optCreate!.gasUsed),
      },
      {
        operation: "Escrow Fund",
        baselineGas: Number(baseFund!.gasUsed),
        optimizedGas: Number(optFund!.gasUsed),
        savingsPct: pct(baseFund!.gasUsed, optFund!.gasUsed),
      },
      {
        operation: "Escrow Release",
        baselineGas: Number(baseRel!.gasUsed),
        optimizedGas: Number(optRel!.gasUsed),
        savingsPct: pct(baseRel!.gasUsed, optRel!.gasUsed),
      },
      {
        operation: "Offline Single Settle",
        baselineGas: Number(baseSettleTx!.gasUsed),
        optimizedGas: individualOptGas,
        savingsPct: pct(baseSettleTx!.gasUsed, optSettleTx!.gasUsed),
      },
    ];

    expect(contractComparisons[0].optimizedGas).to.be.lessThan(contractComparisons[0].baselineGas);
    expect(batchResults[4].avgGasPerPayment).to.be.lessThan(batchResults[0].avgGasPerPayment);

    const outDir = path.resolve(__dirname, "../../research/results");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, "gas_comparison_phase5.json"),
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          network: "hardhat",
          contractComparisons,
          batchResults,
        },
        null,
        2
      )
    );
  });
});
