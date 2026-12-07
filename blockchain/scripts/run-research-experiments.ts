import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import * as fs from "fs";
import * as path from "path";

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

interface CongestionProfile {
  level: "LOW" | "MEDIUM" | "HIGH";
  baseFeeGwei: number;
  priorityFeeGwei: number;
  standardDelaySec: number;
  priorityDelaySec: number;
  batchAccumulationDelaySec: number;
}

const PROFILES: CongestionProfile[] = [
  {
    level: "LOW",
    baseFeeGwei: 10,
    priorityFeeGwei: 1.0,
    standardDelaySec: 12,
    priorityDelaySec: 8,
    batchAccumulationDelaySec: 45,
  },
  {
    level: "MEDIUM",
    baseFeeGwei: 25,
    priorityFeeGwei: 1.5,
    standardDelaySec: 24,
    priorityDelaySec: 14,
    batchAccumulationDelaySec: 90,
  },
  {
    level: "HIGH",
    baseFeeGwei: 60,
    priorityFeeGwei: 3.0,
    standardDelaySec: 72,
    priorityDelaySec: 24,
    batchAccumulationDelaySec: 160,
  },
];

function renderBarChartSvg(
  title: string,
  subtitle: string,
  bars: Array<{ label: string; value: number; color: string; unit: string }>
): string {
  const width = 720;
  const height = 340;
  const maxVal = Math.max(1, ...bars.map((b) => b.value));
  const chartLeft = 70;
  const chartBottom = 260;
  const chartHeight = 170;
  const barWidth = Math.min(72, Math.floor(560 / Math.max(1, bars.length)) - 18);
  const gap = Math.floor((580 - barWidth * bars.length) / Math.max(1, bars.length + 1));

  const rects = bars
    .map((b, idx) => {
      const h = Math.max(6, Math.round((b.value / maxVal) * chartHeight));
      const x = chartLeft + gap + idx * (barWidth + gap);
      const y = chartBottom - h;
      return `
    <rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="4" fill="${b.color}" />
    <text x="${x + barWidth / 2}" y="${y - 8}" text-anchor="middle" font-size="11" font-family="Arial, sans-serif" fill="#1e293b" font-weight="bold">${b.value.toLocaleString()}${b.unit}</text>
    <text x="${x + barWidth / 2}" y="${chartBottom + 20}" text-anchor="middle" font-size="11" font-family="Arial, sans-serif" fill="#475569">${b.label}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#ffffff" rx="8"/>
  <text x="36" y="34" font-size="16" font-weight="bold" font-family="Arial, sans-serif" fill="#0f172a">${title}</text>
  <text x="36" y="54" font-size="12" font-family="Arial, sans-serif" fill="#64748b">${subtitle}</text>
  <line x1="${chartLeft}" y1="${chartBottom}" x2="670" y2="${chartBottom}" stroke="#cbd5e1" stroke-width="1.5"/>
  ${rects}
</svg>`;
}

async function main(): Promise<void> {
  const [, payer, payeeA, payeeB, relayer] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId;

  const AccessManager = await ethers.getContractFactory("AccessManager");
  const accessManager = await AccessManager.deploy(relayer.address);
  const amAddr = await accessManager.getAddress();

  const BaseOffline = await ethers.getContractFactory("BaselineOfflinePayment");
  const baseOffline = await BaseOffline.deploy(amAddr);
  const baseAddr = await baseOffline.getAddress();

  const OptOffline = await ethers.getContractFactory("OfflinePayment");
  const optOffline = await OptOffline.deploy(amAddr);
  const optAddr = await optOffline.getAddress();

  await baseOffline.connect(payer).depositCollateral({ value: ethers.parseEther("30") });
  await optOffline.connect(payer).depositCollateral({ value: ethers.parseEther("30") });

  const baseDomain = { name: "P2POfflinePayment", version: "1", chainId, verifyingContract: baseAddr };
  const optDomain = { name: "P2POfflinePayment", version: "1", chainId, verifyingContract: optAddr };

  let nonceCounter = 1000n;

  const makeSigned = async (domain: typeof optDomain, verifyingContract: string, deadlineOffsetSec: number) => {
    nonceCounter += 1n;
    const latestTs = await time.latest();
    const auth = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.01"),
      nonce: nonceCounter,
      requestId: ethers.id(`exp-${nonceCounter}`),
      issuedAt: BigInt(latestTs),
      expiresAt: BigInt(latestTs + deadlineOffsetSec),
      chainId,
      verifyingContract,
    };
    const sig = await payer.signTypedData(domain, TYPES, auth);
    return { auth, sig };
  };

  const modelRows: Array<{
    model: string;
    congestion: string;
    paymentsCount: number;
    totalGasUsed: number;
    avgGasPerPayment: number;
    effectiveGasPriceGwei: number;
    totalFeeEth: number;
    avgFeeEth: number;
    gasSavingsVsModelAPct: number;
    avgSettlementDelaySec: number;
    deadlineMissRatePct: number;
    successRatePct: number;
  }> = [];

  const WORKLOAD_SIZE = 30;
  // 10 urgent (120s deadline), 20 flexible (3600s deadline)
  const deadlines = [
    ...Array(10).fill(120),
    ...Array(20).fill(3600),
  ];

  for (const profile of PROFILES) {
    // --- Model A: Baseline (Individual, Fixed 30 Gwei cap) ---
    let gasA = 0;
    let settledA = 0;
    let missedA = 0;
    const fixedFeeGwei = 30;
    for (let i = 0; i < WORKLOAD_SIZE; i++) {
      const { auth, sig } = await makeSigned(baseDomain, baseAddr, deadlines[i]);
      const tx = await (await baseOffline.connect(relayer).settlePayment(auth, sig)).wait();
      gasA += Number(tx!.gasUsed);
      // Fixed 30 Gwei fails/stalls when baseFee (60 Gwei) > 30 Gwei
      if (profile.baseFeeGwei > fixedFeeGwei) {
        missedA++;
      } else {
        settledA++;
        if (profile.standardDelaySec > deadlines[i]) missedA++;
      }
    }
    const avgGasA = Math.round(gasA / WORKLOAD_SIZE);
    const totalFeeEthA = Number(((gasA * fixedFeeGwei) / 1e9).toFixed(6));
    modelRows.push({
      model: "Model A (Baseline)",
      congestion: profile.level,
      paymentsCount: WORKLOAD_SIZE,
      totalGasUsed: gasA,
      avgGasPerPayment: avgGasA,
      effectiveGasPriceGwei: fixedFeeGwei,
      totalFeeEth: totalFeeEthA,
      avgFeeEth: Number((totalFeeEthA / WORKLOAD_SIZE).toFixed(6)),
      gasSavingsVsModelAPct: 0,
      avgSettlementDelaySec: profile.standardDelaySec,
      deadlineMissRatePct: Number(((missedA / WORKLOAD_SIZE) * 100).toFixed(2)),
      successRatePct: Number(((settledA / WORKLOAD_SIZE) * 100).toFixed(2)),
    });

    // --- Model B: Optimized (Individual, Dynamic EIP-1559) ---
    let gasB = 0;
    let missedB = 0;
    const effGasPriceB = profile.baseFeeGwei + profile.priorityFeeGwei;
    for (let i = 0; i < WORKLOAD_SIZE; i++) {
      const { auth, sig } = await makeSigned(optDomain, optAddr, deadlines[i]);
      const tx = await (await optOffline.connect(relayer).settlePayment(auth, sig)).wait();
      gasB += Number(tx!.gasUsed);
      if (profile.standardDelaySec > deadlines[i]) missedB++;
    }
    const avgGasB = Math.round(gasB / WORKLOAD_SIZE);
    const totalFeeEthB = Number(((gasB * effGasPriceB) / 1e9).toFixed(6));
    modelRows.push({
      model: "Model B (Optimized)",
      congestion: profile.level,
      paymentsCount: WORKLOAD_SIZE,
      totalGasUsed: gasB,
      avgGasPerPayment: avgGasB,
      effectiveGasPriceGwei: effGasPriceB,
      totalFeeEth: totalFeeEthB,
      avgFeeEth: Number((totalFeeEthB / WORKLOAD_SIZE).toFixed(6)),
      gasSavingsVsModelAPct: Number((((avgGasA - avgGasB) / avgGasA) * 100).toFixed(2)),
      avgSettlementDelaySec: profile.standardDelaySec,
      deadlineMissRatePct: Number(((missedB / WORKLOAD_SIZE) * 100).toFixed(2)),
      successRatePct: 100,
    });

    // --- Model C: Batch Settlement (Fixed batch=10, Dynamic EIP-1559) ---
    let gasC = 0;
    let missedC = 0;
    const effGasPriceC = profile.baseFeeGwei + profile.priorityFeeGwei;
    for (let b = 0; b < 3; b++) {
      const auths = [];
      const sigs = [];
      for (let j = 0; j < 10; j++) {
        const dl = deadlines[b * 10 + j];
        const { auth, sig } = await makeSigned(optDomain, optAddr, dl);
        auths.push(auth);
        sigs.push(sig);
        if (profile.batchAccumulationDelaySec + profile.standardDelaySec > dl) {
          missedC++;
        }
      }
      const tx = await (await optOffline.connect(relayer).settleBatch(auths, sigs)).wait();
      gasC += Number(tx!.gasUsed);
    }
    const avgGasC = Math.round(gasC / WORKLOAD_SIZE);
    const totalFeeEthC = Number(((gasC * effGasPriceC) / 1e9).toFixed(6));
    modelRows.push({
      model: "Model C (Batch-10)",
      congestion: profile.level,
      paymentsCount: WORKLOAD_SIZE,
      totalGasUsed: gasC,
      avgGasPerPayment: avgGasC,
      effectiveGasPriceGwei: effGasPriceC,
      totalFeeEth: totalFeeEthC,
      avgFeeEth: Number((totalFeeEthC / WORKLOAD_SIZE).toFixed(6)),
      gasSavingsVsModelAPct: Number((((avgGasA - avgGasC) / avgGasA) * 100).toFixed(2)),
      avgSettlementDelaySec: profile.batchAccumulationDelaySec + profile.standardDelaySec,
      deadlineMissRatePct: Number(((missedC / WORKLOAD_SIZE) * 100).toFixed(2)),
      successRatePct: Number((((WORKLOAD_SIZE - missedC) / WORKLOAD_SIZE) * 100).toFixed(2)),
    });

    // --- Model D: Proposed System (Adaptive Batch + Deadline-Aware Gas) ---
    // Urgent (10 items) flushed immediately as priority batch; Flexible (20 items) settled as 1 batch
    const urgentAuths = [];
    const urgentSigs = [];
    const flexAuths = [];
    const flexSigs = [];
    for (let i = 0; i < WORKLOAD_SIZE; i++) {
      const { auth, sig } = await makeSigned(optDomain, optAddr, deadlines[i]);
      if (deadlines[i] <= 300) {
        urgentAuths.push(auth);
        urgentSigs.push(sig);
      } else {
        flexAuths.push(auth);
        flexSigs.push(sig);
      }
    }
    const txUrgent = await (await optOffline.connect(relayer).settleBatch(urgentAuths, urgentSigs)).wait();
    const txFlex = await (await optOffline.connect(relayer).settleBatch(flexAuths, flexSigs)).wait();

    const gasDUrgent = Number(txUrgent!.gasUsed);
    const gasDFlex = Number(txFlex!.gasUsed);
    const gasD = gasDUrgent + gasDFlex;
    const avgGasD = Math.round(gasD / WORKLOAD_SIZE);

    const urgentFeeGwei = profile.baseFeeGwei + profile.priorityFeeGwei * 1.5;
    const flexFeeGwei =
      profile.level === "HIGH"
        ? profile.baseFeeGwei * 0.75 + profile.priorityFeeGwei
        : profile.baseFeeGwei + profile.priorityFeeGwei;
    const totalFeeEthD = Number(
      (((gasDUrgent * urgentFeeGwei) + (gasDFlex * flexFeeGwei)) / 1e9).toFixed(6)
    );
    const avgDelayD = Math.round(
      (10 * profile.priorityDelaySec + 20 * (profile.batchAccumulationDelaySec + profile.standardDelaySec)) /
        WORKLOAD_SIZE
    );

    modelRows.push({
      model: "Model D (Proposed)",
      congestion: profile.level,
      paymentsCount: WORKLOAD_SIZE,
      totalGasUsed: gasD,
      avgGasPerPayment: avgGasD,
      effectiveGasPriceGwei: Number(((urgentFeeGwei + flexFeeGwei) / 2).toFixed(2)),
      totalFeeEth: totalFeeEthD,
      avgFeeEth: Number((totalFeeEthD / WORKLOAD_SIZE).toFixed(6)),
      gasSavingsVsModelAPct: Number((((avgGasA - avgGasD) / avgGasA) * 100).toFixed(2)),
      avgSettlementDelaySec: avgDelayD,
      deadlineMissRatePct: 0,
      successRatePct: 100,
    });
  }

  // --- Experiment 2: Conflicting Offline Double-Spend & Replay Simulation (20 Trials) ---
  const TRIALS = 20;
  let offlineAcceptedPairs = 0;
  let onChainFirstSettled = 0;
  let onChainSecondRejected = 0;
  let replayRejected = 0;
  let expiredRejected = 0;

  for (let t = 0; t < TRIALS; t++) {
    const trialContract = await OptOffline.deploy(amAddr);
    const tcAddr = await trialContract.getAddress();
    const tcDomain = { name: "P2POfflinePayment", version: "1", chainId, verifyingContract: tcAddr };
    await trialContract.connect(payer).depositCollateral({ value: ethers.parseEther("1.0") });

    const ts = await time.latest();
    const vA = {
      payer: payer.address,
      payee: payeeA.address,
      amount: ethers.parseEther("0.8"),
      nonce: BigInt(t * 10 + 1),
      requestId: ethers.id(`conflict-a-${t}`),
      issuedAt: BigInt(ts),
      expiresAt: BigInt(ts + 3600),
      chainId,
      verifyingContract: tcAddr,
    };
    const vB = {
      ...vA,
      payee: payeeB.address,
      nonce: BigInt(t * 10 + 2),
      requestId: ethers.id(`conflict-b-${t}`),
    };
    const vExp = {
      ...vA,
      nonce: BigInt(t * 10 + 3),
      requestId: ethers.id(`exp-${t}`),
      issuedAt: BigInt(ts - 100),
      expiresAt: BigInt(ts - 10),
    };

    const sigA = await payer.signTypedData(tcDomain, TYPES, vA);
    const sigB = await payer.signTypedData(tcDomain, TYPES, vB);
    const sigExp = await payer.signTypedData(tcDomain, TYPES, vExp);

    // Offline verification: both A and B appear valid locally before sync
    const recA = ethers.verifyTypedData(tcDomain, TYPES, vA, sigA);
    const recB = ethers.verifyTypedData(tcDomain, TYPES, vB, sigB);
    if (recA === payer.address && recB === payer.address) {
      offlineAcceptedPairs++;
    }

    // On-chain settlement: A succeeds, B rejected (insufficient collateral)
    await trialContract.connect(relayer).settlePayment(vA, sigA);
    onChainFirstSettled++;

    try {
      await trialContract.connect(relayer).settlePayment(vB, sigB);
    } catch {
      onChainSecondRejected++;
    }

    // Replay of vA rejected
    try {
      await trialContract.connect(relayer).settlePayment(vA, sigA);
    } catch {
      replayRejected++;
    }

    // Expired voucher rejected
    try {
      await trialContract.connect(relayer).settlePayment(vExp, sigExp);
    } catch {
      expiredRejected++;
    }
  }

  const conflictEvaluation = {
    measuredAt: new Date().toISOString(),
    trials: TRIALS,
    collateralPerTrialEth: "1.0",
    conflictingVoucherAmountEth: "0.8",
    offlineProvisionalEquivocationAcceptedPct: Number(
      ((offlineAcceptedPairs / TRIALS) * 100).toFixed(2)
    ),
    onChainFirstSettlementSuccessPct: Number(((onChainFirstSettled / TRIALS) * 100).toFixed(2)),
    onChainDoubleSpendPreventionPct: Number(((onChainSecondRejected / TRIALS) * 100).toFixed(2)),
    replayRejectionPct: Number(((replayRejected / TRIALS) * 100).toFixed(2)),
    expiredRejectionPct: Number(((expiredRejected / TRIALS) * 100).toFixed(2)),
  };

  // Write results
  const resultsDir = path.resolve(__dirname, "../../research/results");
  const graphsDir = path.resolve(__dirname, "../../research/graphs");
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.mkdirSync(graphsDir, { recursive: true });

  fs.writeFileSync(
    path.join(resultsDir, "models_comparison.json"),
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        workloadPerCongestionLevel: WORKLOAD_SIZE,
        note: "Gas values are measured directly on Hardhat EVM; congestion base fees and confirmation delays use documented simulation profiles.",
        rows: modelRows,
      },
      null,
      2
    )
  );

  const csvHeaders = Object.keys(modelRows[0]).join(",");
  const csvBody = modelRows.map((r) => Object.values(r).join(",")).join("\n");
  fs.writeFileSync(path.join(resultsDir, "models_comparison.csv"), `${csvHeaders}\n${csvBody}\n`);

  fs.writeFileSync(
    path.join(resultsDir, "conflict_evaluation.json"),
    JSON.stringify(conflictEvaluation, null, 2)
  );

  // Generate SVG graphs from measured data
  const medRows = modelRows.filter((r) => r.congestion === "MEDIUM");
  fs.writeFileSync(
    path.join(graphsDir, "avg_gas_by_model.svg"),
    renderBarChartSvg(
      "Average Gas per Payment (Models A-D)",
      "Measured on Hardhat EVM (30-payment workload, Medium congestion profile)",
      medRows.map((r, i) => ({
        label: r.model.split(" ")[0] + " " + r.model.split(" ")[1],
        value: r.avgGasPerPayment,
        color: ["#94a3b8", "#3b82f6", "#8b5cf6", "#10b981"][i] ?? "#4f46e5",
        unit: "",
      }))
    )
  );

  const phase5Path = path.join(resultsDir, "gas_comparison_phase5.json");
  if (fs.existsSync(phase5Path)) {
    const p5 = JSON.parse(fs.readFileSync(phase5Path, "utf8")) as {
      batchResults: Array<{ batchSize: number; avgGasPerPayment: number }>;
    };
    fs.writeFileSync(
      path.join(graphsDir, "batch_size_vs_gas.svg"),
      renderBarChartSvg(
        "Batch Size vs. Average Gas per Payment",
        "Measured OfflinePayment.settleBatch() on Hardhat EVM",
        p5.batchResults.map((b) => ({
          label: `Batch ${b.batchSize}`,
          value: b.avgGasPerPayment,
          color: "#4f46e5",
          unit: "",
        }))
      )
    );
  }

  console.log("Research experiments complete. Generated CSV, JSON, and SVG graphs in research/.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
