# System Architecture & Technical Design

**Project:** Design and Development of a Secure Blockchain-Based Peer-to-Peer Payment System Using Smart Contracts

---

## 1. High-Level Four-Layer Architecture

```text
+-------------------------------------------------------------------------+
| 1. PRESENTATION LAYER (React + TypeScript + Vite + Tailwind + PWA)      |
|  - Dashboard, Direct P2P, Receive/QR, Escrow, Offline QR, Gas &         |
|    Research Analytics, Transaction History                              |
+------------------------------------+------------------------------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
| 2. APPLICATION LAYER (Browser Services, Ethers v6, IndexedDB, SW)       |
|  - MetaMask EIP-1193 Provider (Connect, Switch Network, EIP-712 Sign)   |
|  - Offline Session-Signer (Scoped, Limit-Bounded, Revocable if needed)  |
|  - IndexedDB Store (Pending Vouchers, Cached Balances, Sync Queue)      |
|  - Service Worker (Offline App Shell Caching & Sync Fallback)           |
+--------------------+-----------------------------------+----------------+
                     | JSON-RPC (Wallet Tx)              | REST API (HTTPS)
                     v                                   v
+----------------------------------------+  +-----------------------------+
| 4. BLOCKCHAIN LAYER (Ethereum EVM)     |  | 3. BACKEND LAYER            |
|  - AccessManager.sol (RBAC/Pause)      |  |    (Node.js + Express +     |
|  - P2PPayment.sol (Direct/Pull Pay)    |<--    SQLite)                  |
|  - Escrow.sol (Conditional/Disputes)   |  |  - Wallet Auth Challenges   |
|  - OfflinePayment.sol (Collateral,     |  |  - Relayer & Nonce Queue    |
|    EIP-712 Verify, Batch Settlement)   |  |  - Adaptive Gas & Batch Mgr |
|  - Baseline Contracts (Research Ref)   |  |  - Event Indexer & Mock SMS |
+----------------------------------------+  +-----------------------------+
```

### Trust Boundaries
1. **Blockchain as Authoritative Source of Truth:** All balances, escrow states, collateral, spent nonces, and settlements are enforced and finalized exclusively on-chain.
2. **Non-Custodial Backend & Frontend:** Neither the Express backend nor SQLite ever requests, receives, or stores user wallet private keys or BIP-39 recovery phrases. SQLite stores only off-chain indexes, pending queues, auth nonces, and research benchmarks.
3. **Provisional vs. Confirmed Separation:** Offline signed authorizations (`ACCEPTED_OFFLINE`, `PENDING_SYNC`, `SUBMITTED`) are strictly labeled provisional until a blockchain receipt confirms settlement (`CONFIRMED`).

---

## 2. Smart Contract Interfaces & State Machines

All contracts target Solidity `^0.8.28` with OpenZeppelin Contracts `5.x` (`AccessControl`, `ReentrancyGuard`, `Pausable`, `EIP712`, `ECDSA`).

### 2.1 `IAccessManager` (`AccessManager.sol`)
- Roles: `DEFAULT_ADMIN_ROLE`, `ARBITER_ROLE`, `RELAYER_ROLE`, `PAUSER_ROLE`.
- Exposes `isAdmin(address)`, `isArbiter(address)`, `isRelayer(address)`, `isPauser(address)`, `paused()`.
- Emergency pause affects state-mutating payment/settlement entry points where configured, while **never** allowing admins to sweep or arbitrarily withdraw user funds or deposited collateral.

### 2.2 `IP2PPayment` (`P2PPayment.sol`)
- `sendDirectPayment(address recipient) external payable` — validates non-zero recipient (`!= address(0)` and `!= msg.sender`), non-zero value, checks `paused()`, credits recipient's pull-withdrawal balance (or optional direct mode with pull fallback), emits `PaymentSent(paymentId, sender, recipient, amount, timestamp)`.
- `withdraw() external` — pull-payment withdrawal using Checks-Effects-Interactions + `ReentrancyGuard`.
- `withdrawableBalance(address account) external view returns (uint256)`.

### 2.3 `IEscrow` (`Escrow.sol`)
- States: `CREATED (0)`, `FUNDED (1)`, `RELEASED (2)`, `DISPUTED (3)`, `REFUNDED (4)`, `CANCELLED (5)`.
- Transitions:
  - `createEscrow(address payee, address arbiter, uint64 deadline, bytes32 termsHash) external returns (uint256 escrowId)` -> `CREATED`
  - `fundEscrow(uint256 escrowId) external payable` (`CREATED -> FUNDED`, exact or positive deposit by payer before deadline)
  - `cancelEscrow(uint256 escrowId) external` (`CREATED -> CANCELLED`, payer only)
  - `markDelivered(uint256 escrowId) external` (`FUNDED -> FUNDED`, sets `delivered = true`, payee only)
  - `releaseFunds(uint256 escrowId) external` (`FUNDED -> RELEASED`, payer only, credits `withdrawableBalance[payee]`)
  - `raiseDispute(uint256 escrowId) external` (`FUNDED -> DISPUTED`, payer or payee)
  - `resolveDispute(uint256 escrowId, bool releaseToPayee) external` (`DISPUTED -> RELEASED` or `REFUNDED`, assigned `arbiter` only, verified via `AccessManager` or explicit agreement arbiter)
  - `claimRefund(uint256 escrowId) external` (`FUNDED` after deadline -> `REFUNDED`, payer only; expired `DISPUTED` escrows follow explicit timeout rule: after `deadline + disputeGracePeriod`, if arbiter has not resolved, payer can reclaim or contract enforces defined rule so funds are never permanently locked)
  - `withdraw() external` — pull-payment pattern with `ReentrancyGuard`.

### 2.4 `IOfflinePayment` (`OfflinePayment.sol`)
- Pre-funded collateral & spending policy:
  - `depositCollateral() external payable`
  - `configureSpendingLimit(uint256 maxPerTx, uint256 maxCumulativeOffline) external`
  - `authorizeSessionSigner(address sessionSigner, uint256 spendingCap, uint64 expiresAt) external` (explicitly authorized, narrowly scoped offline session key if MetaMask cannot sign offline)
  - `revokeSessionSigner(address sessionSigner) external`
  - `requestCollateralWithdrawal(uint256 amount) external` / `finalizeCollateralWithdrawal() external` (time-locked withdrawal window so collateral cannot be rugged mid-sync)
- EIP-712 `PaymentAuthorization` struct:
  ```solidity
  struct PaymentAuthorization {
      address payer;          // Main wallet holding deposited collateral
      address payee;          // Intended recipient (recipient-bound)
      uint256 amount;         // Amount in wei
      uint256 nonce;          // Unique monotonically or randomly generated voucher nonce
      bytes32 requestId;      // Receiver's payment request identifier
      uint64 issuedAt;        // Unix timestamp of issuance
      uint64 expiresAt;       // Unix timestamp of expiration
      uint256 chainId;        // Explicit chain ID check (31337 or 11155111)
      address verifyingContract; // Explicit contract address check
  }
  ```
- Settlement functions:
  - `settlePayment(PaymentAuthorization calldata auth, bytes calldata signature) external returns (bool)`
  - `settleBatch(PaymentAuthorization[] calldata auths, bytes[] calldata signatures) external returns (uint256 settledCount)` — bounded by `MAX_BATCH_SIZE = 50`, validates each item individually in internal helper/try-style validation without letting one invalid/replayed/expired item revert valid items in the batch, emitting `OfflinePaymentSettled` for accepted items and `OfflinePaymentRejected(payer, nonce, reasonCode)` for rejected items.

---

## 3. Offline Payment Security Limitations & Threat Model

### What the System Guarantees On-Chain
1. **No Double Settlement:** Once `(payer, nonce)` is marked redeemed on-chain, any duplicate submission (by payee, relayer, or attacker) is rejected.
2. **No Over-Collateral Settlement:** `OfflinePayment.sol` never settles an authorization exceeding `collateral[payer]` or the payer's configured spending limits.
3. **Domain & Replay Binding:** EIP-712 domain (`name`, `version`, `chainId`, `verifyingContract`) + explicit `chainId` & `verifyingContract` fields prevent cross-chain and cross-contract replay.
4. **Recipient Binding:** `payee` is signed inside the authorization; an intermediary cannot redirect funds to themselves.

### Honest Research Limitations (Offline Double-Spending)
- **Offline Equivocation Risk:** Without continuous internet connectivity, Trusted Execution Environments (TEE/Secure Enclave), or recipient-specific locked channels, a malicious payer who deposited `1.0 ETH` can sign two offline authorizations of `0.8 ETH` each to two different offline merchants (`Merchant A` and `Merchant B`) using distinct nonces (`nonce = 1`, `nonce = 2`).
- **Outcome:** Both `Merchant A` and `Merchant B` can independently verify the EIP-712 signatures offline and accept the payment as **provisional**. When connectivity returns, whichever authorization is settled on-chain **first** succeeds (`0.8 ETH`), leaving `0.2 ETH` collateral; the second authorization fails on-chain due to insufficient collateral (`InsufficientCollateral`).
- **Mitigation & Scope:**
  - UI strictly labels offline payments as **Provisional (Unsettled)** until on-chain confirmation.
  - Configurable offline spending caps limit maximum exposure per voucher and per offline session.
  - Withdrawal time-locks prevent a payer from depositing, spending offline, and racing to withdraw collateral before a merchant reconnects.
  - **MetaMask Offline Signing Constraint:** MetaMask browser extension / mobile wallet typically requires RPC connectivity or unlocked interactive prompts that may fail offline. We will empirically test MetaMask offline behavior in Phase 3 and provide an **explicitly authorized, on-chain scoped session-signer** (ephemeral IndexedDB/WebCrypto key with strict spending cap, expiration, and instant on-chain revocation) while **never** exporting or touching the user's main wallet private key.

---

## 4. Compatible Dependency Matrix & Environment Assumptions

Verified against **Node.js v22.14.0**, **npm 10.9.2**, **Python 3.12.6** on Windows 11 (compatible with WSL Ubuntu):

| Layer | Package | Version Strategy | Compatibility Notes |
|---|---|---|---|
| Blockchain | `hardhat` | `^2.28.0` | Hardhat v2 chosen over v3 because `hardhat-gas-reporter`, `solidity-coverage`, and Slither (`crytic-compile`) have mature Hardhat v2 support. |
| Blockchain | `@nomicfoundation/hardhat-toolbox` | `^6.1.2` | Includes Ethers v6 (`^6.14.0`), Mocha/Chai matchers, TypeChain (`ethers-v6`), `hardhat-gas-reporter`, `solidity-coverage`. |
| Blockchain | `@openzeppelin/contracts` | `^5.6.1` | Standard `AccessControl`, `ReentrancyGuard`, `Pausable`, `ECDSA`, `EIP712`. |
| Backend | `express` | `^4.21.2` | Stable middleware ecosystem (`cors`, `helmet`, `express-rate-limit`). |
| Backend | `better-sqlite3` | `^12.11.1` | Prebuilt N-API binaries for Node 22 on Windows and Linux/WSL. |
| Backend | `ethers` | `^6.17.0` | Consistent v6 API across backend, scripts, and frontend. |
| Frontend | `react` / `react-dom` | `^19.0.0` | Paired with `react-router-dom@^7`, TypeScript `~5.8`. |
| Frontend | `vite` / `@tailwindcss/vite` | `^8.0.0` / `^4.3.5` | Supports `vite-plugin-pwa@^2.0.0` (Workbox 7) for Phase 3. |
| QR / Offline | `qrcode`, `jsqr`, `idb` | `1.5.x`, `1.4.x`, `8.x` | Used in Phase 3 for offline QR generation, scanning, and IndexedDB. |
| Security | `slither-analyzer` | Python CLI (Phase 6) | Run via WSL or Python venv (`pip install slither-analyzer`) against Hardhat project. |

### Windows & WSL Compatibility Notes
- All npm scripts avoid POSIX-only shell syntax (`VAR=val cmd`) in favor of `cross-env` or Node/Hardhat config flags so they run identically in PowerShell and WSL bash.
- File paths in Node/TypeScript use `path.resolve` / `path.join` rather than hardcoded `/` or `\`.

---

## 5. Phased Implementation Roadmap

1. **Phase 1 (Current):** Monorepo setup, Hardhat + TypeScript + contract interfaces, Express + SQLite + MetaMask challenge-response auth, React + Vite + Tailwind MetaMask wallet UI, smoke tests.
2. **Phase 2:** `AccessManager.sol`, `P2PPayment.sol`, `Escrow.sol`, unit/security tests, Direct & Escrow UI pages, event indexing.
3. **Phase 3:** PWA & IndexedDB, QR generation/scanning, EIP-712 offline signing + session-signer evaluation, `OfflinePayment.sol`, Offline Dashboard.
4. **Phase 4:** Non-custodial Relayer, SQLite sync queue, exponential backoff retry, duplicate/conflict detection, Transaction History & CSV export.
5. **Phase 5:** Baseline vs Optimized contracts, `hardhat-gas-reporter`, `settleBatch`, Adaptive EIP-1559 Gas Manager, Deadline-Aware Batch Scheduler.
6. **Phase 6:** >90% coverage, Slither audit, congestion & double-spend simulation experiments (Models A–D), CSV/JSON datasets & graphs, Research Analytics UI.
7. **Phase 7:** Sepolia deployment (with local Hardhat fallback), end-to-end verification, full academic documentation.
8. **Phase 8:** Optional Mock SMS Gateway, compact SMS encoding, multipart handling, relayer settlement.
