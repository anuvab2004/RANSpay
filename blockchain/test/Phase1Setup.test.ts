import { expect } from "chai";
import { ethers } from "hardhat";

describe("Phase 1: Blockchain Workspace & Local Network Setup", function () {
  it("should connect to the local Hardhat network with chainId 31337", async function () {
    const network = await ethers.provider.getNetwork();
    expect(network.chainId).to.equal(31337n);
  });

  it("should provision pre-funded local test accounts without real money", async function () {
    const signers = await ethers.getSigners();
    expect(signers.length).to.be.greaterThanOrEqual(5);

    const balance = await ethers.provider.getBalance(signers[0].address);
    expect(balance).to.be.greaterThan(ethers.parseEther("1000"));
  });

  it("should support EIP-1559 fee queries and native test transfers", async function () {
    const [sender, recipient] = await ethers.getSigners();
    const feeData = await ethers.provider.getFeeData();
    expect(feeData.gasPrice).to.not.be.null;

    const before = await ethers.provider.getBalance(recipient.address);
    const amount = ethers.parseEther("1.0");
    const tx = await sender.sendTransaction({ to: recipient.address, value: amount });
    const receipt = await tx.wait();

    expect(receipt?.status).to.equal(1);
    const after = await ethers.provider.getBalance(recipient.address);
    expect(after - before).to.equal(amount);
  });
});
