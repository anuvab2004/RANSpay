import Database from "better-sqlite3";
import { Contract, ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";

export interface IndexerSyncResult {
  chainId: number;
  latestBlock: number;
  indexedPayments: number;
  indexedEscrows: number;
  indexedOfflineSettlements: number;
}

const P2P_INDEXER_ABI = [
  "event PaymentSent(uint256 indexed paymentId, address indexed sender, address indexed recipient, uint256 amount, uint64 timestamp)",
];

const ESCROW_INDEXER_ABI = [
  "function getEscrow(uint256 escrowId) external view returns (tuple(uint256 id, address payer, address payee, address arbiter, uint256 amount, uint64 createdAt, uint64 deadline, bool delivered, uint8 state, bytes32 termsHash))",
  "function totalEscrows() external view returns (uint256)",
];

const OFFLINE_INDEXER_ABI = [
  "event OfflinePaymentSettled(address indexed payer, address indexed payee, uint256 indexed nonce, bytes32 requestId, uint256 amount, address settledBy)",
];

const ESCROW_STATES = [
  "CREATED",
  "FUNDED",
  "RELEASED",
  "DISPUTED",
  "REFUNDED",
  "CANCELLED",
];

function loadChainDeployment(chainId: number): {
  P2PPayment?: string;
  Escrow?: string;
  OfflinePayment?: string;
} {
  const deploymentPath = path.resolve(
    __dirname,
    `../../../blockchain/deployments/${chainId}.json`
  );
  let fileContracts: Record<string, string> = {};
  if (fs.existsSync(deploymentPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as {
        contracts?: Record<string, string>;
      };
      fileContracts = parsed.contracts ?? {};
    } catch {
      fileContracts = {};
    }
  }
  return {
    P2PPayment: process.env.P2P_PAYMENT_ADDRESS || fileContracts.P2PPayment,
    Escrow: process.env.ESCROW_ADDRESS || fileContracts.Escrow,
    OfflinePayment: process.env.OFFLINE_PAYMENT_ADDRESS || fileContracts.OfflinePayment,
  };
}

export class EventIndexer {
  constructor(
    private readonly db: Database.Database,
    private readonly rpcUrl: string
  ) {}

  public async syncAllEvents(): Promise<IndexerSyncResult> {
    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(this.rpcUrl);
      const [network, latestBlock] = await Promise.all([
        provider.getNetwork(),
        provider.getBlockNumber(),
      ]);
      const chainId = Number(network.chainId);
      const contracts = loadChainDeployment(chainId);

      let indexedPayments = 0;
      let indexedEscrows = 0;
      let indexedOfflineSettlements = 0;

      if (contracts.P2PPayment && ethers.isAddress(contracts.P2PPayment)) {
        const p2p = new Contract(contracts.P2PPayment, P2P_INDEXER_ABI, provider);
        const logs = await p2p.queryFilter(p2p.filters.PaymentSent(), 0, latestBlock);
        for (const log of logs) {
          if (!("args" in log) || !log.args) continue;
          const receipt = await provider.getTransactionReceipt(log.transactionHash);
          const gasUsed = receipt?.gasUsed ?? 0n;
          const gasPrice = receipt?.gasPrice ?? 0n;
          this.db
            .prepare(
              `INSERT INTO transactions (
                 tx_hash, payment_mode, sender, recipient, amount_wei, status,
                 chain_id, block_number, gas_used, effective_gas_price, fee_wei,
                 created_at, confirmed_at
               ) VALUES (?, 'DIRECT_P2P', ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(tx_hash) DO UPDATE SET
                 status = 'CONFIRMED',
                 block_number = excluded.block_number,
                 gas_used = excluded.gas_used,
                 effective_gas_price = excluded.effective_gas_price,
                 fee_wei = excluded.fee_wei`
            )
            .run(
              log.transactionHash,
              ethers.getAddress(log.args.sender as string),
              ethers.getAddress(log.args.recipient as string),
              (log.args.amount as bigint).toString(),
              chainId,
              log.blockNumber,
              gasUsed.toString(),
              gasPrice.toString(),
              (gasUsed * gasPrice).toString(),
              Number(log.args.timestamp),
              Number(log.args.timestamp)
            );
          indexedPayments++;
        }
      }

      if (contracts.Escrow && ethers.isAddress(contracts.Escrow)) {
        const escrow = new Contract(contracts.Escrow, ESCROW_INDEXER_ABI, provider);
        const total = Number((await escrow.totalEscrows()) as bigint);
        for (let i = 1; i <= total; i++) {
          const item = await escrow.getEscrow(i);
          this.db
            .prepare(
              `INSERT INTO escrows (
                 escrow_id, chain_id, payer, payee, arbiter, amount_wei,
                 state, delivered, created_at, deadline, tx_hash
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
               ON CONFLICT(escrow_id, chain_id) DO UPDATE SET
                 amount_wei = excluded.amount_wei,
                 state = excluded.state,
                 delivered = excluded.delivered`
            )
            .run(
              Number(item.id),
              chainId,
              ethers.getAddress(item.payer),
              ethers.getAddress(item.payee),
              ethers.getAddress(item.arbiter),
              (item.amount as bigint).toString(),
              ESCROW_STATES[Number(item.state)] ?? "CREATED",
              item.delivered ? 1 : 0,
              Number(item.createdAt),
              Number(item.deadline)
            );
          indexedEscrows++;
        }
      }

      if (contracts.OfflinePayment && ethers.isAddress(contracts.OfflinePayment)) {
        const offline = new Contract(
          contracts.OfflinePayment,
          OFFLINE_INDEXER_ABI,
          provider
        );
        const logs = await offline.queryFilter(
          offline.filters.OfflinePaymentSettled(),
          0,
          latestBlock
        );
        const now = Math.floor(Date.now() / 1000);
        for (const log of logs) {
          if (!("args" in log) || !log.args) continue;
          const receipt = await provider.getTransactionReceipt(log.transactionHash);
          const gasUsed = receipt?.gasUsed ?? 0n;
          const gasPrice = receipt?.gasPrice ?? 0n;
          this.db
            .prepare(
              `INSERT INTO transactions (
                 tx_hash, payment_mode, sender, recipient, amount_wei, status,
                 chain_id, block_number, gas_used, effective_gas_price, fee_wei,
                 created_at, confirmed_at
               ) VALUES (?, 'OFFLINE_SETTLEMENT', ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(tx_hash) DO NOTHING`
            )
            .run(
              log.transactionHash,
              ethers.getAddress(log.args.payer as string),
              ethers.getAddress(log.args.payee as string),
              (log.args.amount as bigint).toString(),
              chainId,
              log.blockNumber,
              gasUsed.toString(),
              gasPrice.toString(),
              (gasUsed * gasPrice).toString(),
              now,
              now
            );
          indexedOfflineSettlements++;
        }
      }

      return {
        chainId,
        latestBlock,
        indexedPayments,
        indexedEscrows,
        indexedOfflineSettlements,
      };
    } finally {
      provider?.destroy();
    }
  }
}
