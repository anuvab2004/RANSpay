import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main(): Promise<void> {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const defaultArbiter = signers[2] ?? deployer;
  const defaultRelayer = signers[19] ?? deployer;

  console.log("Deploying all Phase 2 & 3 contracts to:", network.name);
  console.log("Deployer:", deployer.address);

  const AccessManager = await ethers.getContractFactory("AccessManager");
  const accessManager = await AccessManager.deploy(deployer.address);
  await accessManager.waitForDeployment();
  const accessManagerAddress = await accessManager.getAddress();

  const ARBITER_ROLE = await accessManager.ARBITER_ROLE();
  const RELAYER_ROLE = await accessManager.RELAYER_ROLE();

  await (await accessManager.grantRole(ARBITER_ROLE, defaultArbiter.address)).wait();
  if (defaultArbiter.address !== deployer.address) {
    await (await accessManager.grantRole(ARBITER_ROLE, deployer.address)).wait();
  }
  await (await accessManager.grantRole(RELAYER_ROLE, defaultRelayer.address)).wait();

  const P2PPayment = await ethers.getContractFactory("P2PPayment");
  const p2pPayment = await P2PPayment.deploy(accessManagerAddress);
  await p2pPayment.waitForDeployment();
  const p2pPaymentAddress = await p2pPayment.getAddress();

  const DISPUTE_GRACE_PERIOD = 7 * 24 * 3600;
  const Escrow = await ethers.getContractFactory("Escrow");
  const escrow = await Escrow.deploy(accessManagerAddress, DISPUTE_GRACE_PERIOD);
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();

  const OfflinePayment = await ethers.getContractFactory("OfflinePayment");
  const offlinePayment = await OfflinePayment.deploy(accessManagerAddress);
  await offlinePayment.waitForDeployment();
  const offlinePaymentAddress = await offlinePayment.getAddress();

  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  const deploymentInfo = {
    network: network.name,
    chainId,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    defaultArbiter: defaultArbiter.address,
    defaultRelayer: defaultRelayer.address,
    contracts: {
      AccessManager: accessManagerAddress,
      P2PPayment: p2pPaymentAddress,
      Escrow: escrowAddress,
      OfflinePayment: offlinePaymentAddress,
    },
  };

  const deploymentsDir = path.resolve(__dirname, "../deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  fs.writeFileSync(
    path.join(deploymentsDir, `${chainId}.json`),
    JSON.stringify(deploymentInfo, null, 2)
  );

  const frontendDeploymentsPath = path.resolve(
    __dirname,
    "../../frontend/src/blockchain/deployments.json"
  );
  let allDeployments: Record<string, unknown> = {};
  if (fs.existsSync(frontendDeploymentsPath)) {
    allDeployments = JSON.parse(fs.readFileSync(frontendDeploymentsPath, "utf8"));
  }
  allDeployments[String(chainId)] = deploymentInfo;
  fs.writeFileSync(frontendDeploymentsPath, JSON.stringify(allDeployments, null, 2));

  console.log("Deployment complete:");
  console.log(JSON.stringify(deploymentInfo, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
