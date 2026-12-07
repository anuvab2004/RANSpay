import deploymentsJson from "./deployments.json";

export interface ChainDeployment {
  network: string;
  chainId: number;
  deployer: string;
  defaultArbiter: string;
  defaultRelayer: string;
  contracts: {
    AccessManager: string;
    P2PPayment: string;
    Escrow: string;
    OfflinePayment?: string;
  };
}

const deployments = deploymentsJson as Record<string, ChainDeployment>;

export function getDeploymentForChain(chainId: number | null): ChainDeployment | null {
  if (!chainId) return null;
  return deployments[String(chainId)] ?? null;
}

export const ACCESS_MANAGER_ABI = [
  "function isAdmin(address account) external view returns (bool)",
  "function isArbiter(address account) external view returns (bool)",
  "function isRelayer(address account) external view returns (bool)",
  "function isPauser(address account) external view returns (bool)",
  "function paused() external view returns (bool)",
] as const;

export const P2P_PAYMENT_ABI = [
  "function sendDirectPayment(address recipient) external payable returns (uint256 paymentId)",
  "function withdraw() external",
  "function withdrawableBalance(address account) external view returns (uint256)",
  "function totalPayments() external view returns (uint256)",
  "event PaymentSent(uint256 indexed paymentId, address indexed sender, address indexed recipient, uint256 amount, uint64 timestamp)",
  "event Withdrawn(address indexed account, uint256 amount, uint64 timestamp)",
] as const;

export const ESCROW_ABI = [
  "function disputeGracePeriod() external view returns (uint64)",
  "function createEscrow(address payee, address arbiter, uint64 deadline, bytes32 termsHash) external returns (uint256 escrowId)",
  "function fundEscrow(uint256 escrowId) external payable",
  "function cancelEscrow(uint256 escrowId) external",
  "function markDelivered(uint256 escrowId) external",
  "function releaseFunds(uint256 escrowId) external",
  "function raiseDispute(uint256 escrowId) external",
  "function resolveDispute(uint256 escrowId, bool releaseToPayee) external",
  "function claimRefund(uint256 escrowId) external",
  "function withdraw() external",
  "function getEscrow(uint256 escrowId) external view returns (tuple(uint256 id, address payer, address payee, address arbiter, uint256 amount, uint64 createdAt, uint64 deadline, bool delivered, uint8 state, bytes32 termsHash))",
  "function withdrawableBalance(address account) external view returns (uint256)",
  "function totalEscrows() external view returns (uint256)",
  "event EscrowCreated(uint256 indexed escrowId, address indexed payer, address indexed payee, address arbiter, uint64 deadline, bytes32 termsHash)",
  "event EscrowFunded(uint256 indexed escrowId, address indexed payer, uint256 amount)",
  "event DeliveryMarked(uint256 indexed escrowId, address indexed payee, uint64 timestamp)",
  "event EscrowReleased(uint256 indexed escrowId, address indexed payee, uint256 amount)",
  "event EscrowDisputed(uint256 indexed escrowId, address indexed raisedBy, uint64 timestamp)",
  "event DisputeResolved(uint256 indexed escrowId, address indexed arbiter, bool releasedToPayee, uint256 amount)",
  "event EscrowRefunded(uint256 indexed escrowId, address indexed payer, uint256 amount)",
  "event EscrowCancelled(uint256 indexed escrowId, address indexed payer)",
  "event Withdrawn(address indexed account, uint256 amount)",
] as const;

export const ESCROW_STATE_LABELS = [
  "CREATED",
  "FUNDED",
  "RELEASED",
  "DISPUTED",
  "REFUNDED",
  "CANCELLED",
] as const;

export const OFFLINE_PAYMENT_ABI = [
  "function WITHDRAWAL_LOCK_PERIOD() external view returns (uint64)",
  "function MAX_BATCH_SIZE() external view returns (uint256)",
  "function depositCollateral() external payable",
  "function configureSpendingLimit(uint256 maxPerTx, uint256 maxCumulativeOffline) external",
  "function authorizeSessionSigner(address sessionSigner, uint256 spendingCap, uint64 expiresAt) external",
  "function revokeSessionSigner(address sessionSigner) external",
  "function requestCollateralWithdrawal(uint256 amount) external",
  "function finalizeCollateralWithdrawal() external",
  "function settlePayment(tuple(address payer, address payee, uint256 amount, uint256 nonce, bytes32 requestId, uint64 issuedAt, uint64 expiresAt, uint256 chainId, address verifyingContract) auth, bytes signature) external returns (bool)",
  "function settleBatch(tuple(address payer, address payee, uint256 amount, uint256 nonce, bytes32 requestId, uint64 issuedAt, uint64 expiresAt, uint256 chainId, address verifyingContract)[] auths, bytes[] signatures) external returns (uint256 settledCount)",
  "function withdraw() external",
  "function availableCollateral(address payer) external view returns (uint256)",
  "function withdrawableBalance(address account) external view returns (uint256)",
  "function isNonceRedeemed(address payer, uint256 nonce) external view returns (bool)",
  "function getSpendingPolicy(address payer) external view returns (tuple(uint256 maxPerTx, uint256 maxCumulativeOffline, uint256 cumulativeSpent))",
  "function getSessionSigner(address payer, address sessionSigner) external view returns (tuple(bool active, uint64 expiresAt, uint256 spendingCap, uint256 spent))",
  "function getPendingWithdrawal(address payer) external view returns (tuple(uint256 amount, uint64 unlockAt))",
  "event OfflinePaymentSettled(address indexed payer, address indexed payee, uint256 indexed nonce, bytes32 requestId, uint256 amount, address settledBy)",
  "event OfflinePaymentRejected(address indexed payer, uint256 indexed nonce, uint8 reasonCode)",
] as const;
