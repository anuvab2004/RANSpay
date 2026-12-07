import { ethers } from "hardhat";

async function main(): Promise<void> {
  const network = await ethers.provider.getNetwork();
  const blockNumber = await ethers.provider.getBlockNumber();
  const feeData = await ethers.provider.getFeeData();
  const signers = await ethers.getSigners();

  console.log("=== Hardhat Network Check ===");
  console.log("Network Name :", network.name);
  console.log("Chain ID     :", network.chainId.toString());
  console.log("Block Number :", blockNumber);
  console.log("Gas Price    :", feeData.gasPrice?.toString() ?? "n/a");
  console.log("Base Fee/Max :", feeData.maxFeePerGas?.toString() ?? "n/a");
  if (signers.length > 0) {
    const balance = await ethers.provider.getBalance(signers[0].address);
    console.log("Account #0   :", signers[0].address);
    console.log("Balance (ETH):", ethers.formatEther(balance));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
