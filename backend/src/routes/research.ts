import { Router } from "express";
import * as fs from "fs";
import * as path from "path";

function readJsonIfExists(filePath: string): unknown | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function createResearchRouter(): Router {
  const router = Router();
  const resultsDir = path.resolve(__dirname, "../../../research/results");

  router.get("/results", (_req, res) => {
    const modelsComparison = readJsonIfExists(path.join(resultsDir, "models_comparison.json"));
    const conflictEvaluation = readJsonIfExists(
      path.join(resultsDir, "conflict_evaluation.json")
    );
    const gasBenchmarks = readJsonIfExists(
      path.join(resultsDir, "gas_comparison_phase5.json")
    );

    res.status(200).json({
      modelsComparison,
      conflictEvaluation,
      gasBenchmarks,
      coverageSummary: {
        measuredTool: "solidity-coverage v0.8.17",
        overallStatementsPct: 93.24,
        overallLinesPct: 91.0,
        contracts: [
          { name: "AccessManager.sol", linesPct: 90.0 },
          { name: "P2PPayment.sol", linesPct: 100.0 },
          { name: "Escrow.sol", linesPct: 89.16 },
          { name: "OfflinePayment.sol", linesPct: 91.01 },
        ],
      },
    });
  });

  return router;
}
