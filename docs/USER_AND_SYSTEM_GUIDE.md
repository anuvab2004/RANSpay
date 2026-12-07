# ChainPay: Complete System & UI Guide (High-Level to Low-Level)

This guide explains how **ChainPay** (Secure Blockchain-Based Peer-to-Peer Payment System Using Smart Contracts) works from the big picture down to the exact smart contract functions, backend services, database tables, and UI buttons. It is written in plain English while keeping all the exact technical terms used in the codebase.

---

## Part 1: High-Level Overview (The Big Picture)

### 1.1 What Does This App Do?
ChainPay is a **non-custodial Ethereum P2P (peer-to-peer) payment application**. "Non-custodial" means **only you control your money** via your own crypto wallet (MetaMask)—the backend server never holds your private keys or your ETH.

The app supports three ways to pay, plus analytics and history tools:
1. **Online Direct P2P Payments:** Send ETH directly to another wallet through a smart contract using a safe **pull-payment** pattern (the recipient withdraws their credited ETH when ready).
2. **Smart Contract Escrow:** Lock ETH in an agreement with a **Payer**, **Payee**, and authorized **Arbiter**. Funds are released only when delivery is approved, or resolved by the Arbiter if there is a dispute, with automatic timeout refund protection.
3. **Offline QR Payments (Provisional) + Delayed Batch Settlement:** Pre-deposit ETH collateral on-chain, then pay someone *without internet* by signing an **EIP-712** payment voucher and showing it as a **QR code**. When internet returns, the receiver or a **Relayer** submits the signed voucher(s) to the blockchain (individually or in a batch via `settleBatch`) to move real ETH.

### 1.2 The Four-Layer Architecture
When you run the project, you start three processes (`npm run dev:chain`, `npm run dev:backend`, `npm run dev:frontend`) and use MetaMask in your browser. Together they form four layers:

```text
+-----------------------------------------------------------------------------+
| 1. PRESENTATION LAYER (React 19 + TypeScript + Vite + Tailwind CSS)         |
|    Runs in your browser at http://localhost:5173                            |
|    Pages: Dashboard, Send Payment, Receive/QR, Escrow, Offline Pay,         |
|           Gas Analytics, History, Research                                  |
+--------------------------------------+--------------------------------------+
                                       |
                                       v
+-----------------------------------------------------------------------------+
| 2. BROWSER APPLICATION LAYER (Ethers.js v6, MetaMask EIP-1193, IndexedDB)   |
|    - MetaMask signs transactions & auth challenges                          |
|    - Scoped Session Signer (ephemeral key in IndexedDB) signs offline QRs   |
|    - IndexedDB ("chainpay-offline-db") stores vouchers & cached balances    |
+--------------------+-------------------------------------+------------------+
                     | JSON-RPC (Wallet Tx)                | REST API (HTTP)
                     v                                     v
+-----------------------------------------+  +--------------------------------+
| 4. BLOCKCHAIN LAYER (Ethereum EVM)      |  | 3. BACKEND LAYER               |
|    Hardhat Node (127.0.0.1:8545)        |  |    Express + SQLite (:4000)    |
|    - AccessManager.sol (Roles/Pause)    |<-|    - AuthService (Nonces/HMAC) |
|    - P2PPayment.sol (Direct/Pull Pay)   |  |    - EventIndexer (Sync Chain) |
|    - Escrow.sol (Conditional/Disputes)  |  |    - RelayerService & SyncQueue|
|    - OfflinePayment.sol (Collateral,    |  |    - AdaptiveGasManager        |
|      EIP-712 Verify, settleBatch)       |  |    - AdaptiveBatchScheduler    |
+-----------------------------------------+  +--------------------------------+
```

### 1.3 Three Core Trust Rules
1. **Blockchain is the Source of Truth:** Real balances, escrow states, collateral, spent nonces, and final settlements only happen on-chain in Solidity smart contracts.
2. **Non-Custodial Design:** Neither the Express backend nor SQLite ever sees or stores your MetaMask private key or recovery phrase. SQLite only stores an off-chain index of events, pending sync queues, auth nonces, and research data.
3. **Provisional vs. Confirmed Separation:** An offline QR payment (`ACCEPTED_OFFLINE`, `SIGNED`, `PENDING_SYNC`, `SUBMITTED`) is **provisional** (a signed promise). It only becomes **real settled money** (`CONFIRMED`) once a blockchain transaction succeeds on-chain.

---

## Part 2: Complete UI Guide (Every Page, Button, Field & Badge)

### 2.1 Global Header & Sidebar (`Layout.tsx`)
These controls are always visible across the app:

- **Sidebar Navigation Tabs:**
  - **Dashboard (`/`):** Overview of your wallet, node health, active escrows, and recent transactions.
  - **Send Payment (`/send`):** Send direct ETH payments and withdraw received direct payments.
  - **Receive / QR (`/receive`):** Create a payment request QR code and scan/verify incoming offline payment QR codes.
  - **Escrow (`/escrow`):** Create, fund, deliver, release, dispute, resolve, refund, and withdraw escrows.
  - **Offline Pay (`/offline`):** Deposit offline collateral, set spending limits, create an offline session key, sign offline payment QRs, and settle queued vouchers.
  - **Gas Analytics (`/gas`):** Live EIP-1559 fee recommender, baseline vs. optimized contract gas comparison, and base fee history chart.
  - **History (`/history`):** Searchable transaction history from SQLite, manual blockchain event sync, and CSV export.
  - **Research (`/research`):** Experimental comparison of scheduling Models A–D, double-spend/replay test results, and smart contract test coverage.
- **Connectivity Status Badge (Top-Left):**
  - **Online** (green): Browser `navigator.onLine` is `true`.
  - **Offline Mode** (amber): Browser has lost network connectivity (`offline` event).
- **Network Status Badge (Top-Right, when connected):**
  - Shows `"Hardhat Local Network"` (Chain ID `31337`), `"Ethereum Sepolia Testnet"` (Chain ID `11155111`), or `"Unsupported Network (<id>)"` (rose).
- **Network Switch Buttons:**
  - **`Hardhat (31337)` / `Sepolia (11155111)`:** Calls `switchNetwork(targetChainId)` using MetaMask `wallet_switchEthereumChain` (and `wallet_addEthereumChain` if the network isn't added to MetaMask yet).
- **Wallet Pill (Top-Right):**
  - **`Connect MetaMask`:** Triggers `eth_requestAccounts` in MetaMask to connect your wallet.
  - **`<Balance> ETH | 0x1234...abcd` + `Disconnect`:** Shows your live ETH balance and shortened address. Clicking `Disconnect` clears the frontend wallet state and removes the backend auth token from `sessionStorage`.

---

### 2.2 Dashboard Page (`/`)
- **`WalletConnectCard` (Top Panel):**
  - **`Refresh`:** Re-fetches your current network and ETH balance from the RPC provider.
  - **`Connect MetaMask Wallet`:** Shown when disconnected; opens MetaMask connection prompt.
  - **Info Cards:** Shows full `Connected Address`, `Available ETH Balance`, and `Connected Network` (`Chain ID`).
  - **`Sign Auth Challenge` / `Re-authenticate`:** Optional cryptographic login to the backend. Requests a single-use nonce from `POST /api/auth/challenge`, asks MetaMask to sign it (`signer.signMessage`), and verifies it via `POST /api/auth/verify` to store an HMAC-signed session token.
  - **`Disconnect`:** Logs out of the frontend wallet session.
- **4 Summary Metric Cards:**
  - **Wallet Balance:** Live ETH balance from MetaMask/provider.
  - **Offline Collateral:** Currently displays a static `"0.0000 ETH"` placeholder on the Dashboard (live collateral is viewed on `/offline`).
  - **Active Escrows:** Live count of on-chain escrows in `Escrow.sol` whose state is `CREATED`, `FUNDED`, or `DISPUTED`.
  - **Pending Offline Vouchers:** Currently displays a static `"0"` placeholder on the Dashboard (live vouchers are viewed on `/offline`).
- **Backend & Blockchain Node Status Card:**
  - Calls `GET /api/health` and displays:
    - **API Service:** `ok` or `degraded`.
    - **SQLite Index:** `connected` or `disconnected`.
    - **RPC Node (Hardhat/Sepolia):** `Connected (Chain <id>, Block #<n>)` or `Disconnected`.
- **Quick Payment Modules & Recent Transactions:**
  - Shortcut links to `/send`, `/escrow`, `/offline`, plus the latest 5 transactions from `GET /api/transactions`.

---

### 2.3 Send Payment Page (`/send`)
- **Send Direct ETH Payment Form:**
  - **`Scan QR Image`:** File upload (`<input type="file">`) that decodes a QR image using `jsQR`, strips `ethereum:` / `@` / `?` URI parameters if present, checks `ethers.isAddress`, and fills the recipient field.
  - **`Recipient Ethereum Address`:** The `0x...` address receiving the ETH (cannot be `0x0` or your own address).
  - **`Amount (ETH)`:** Amount of ETH to send (must be `> 0`).
  - **`Estimate Fee & Review`:** Validates inputs, calls `P2PPayment.sendDirectPayment.estimateGas(...)` and `provider.getFeeData()`, calculates the estimated max network fee, and opens the **Review** box.
- **Review Panel (shown after clicking `Estimate Fee & Review`):**
  - Displays Recipient, Amount, and Estimated Max Network Fee.
  - **`Confirm & Sign in MetaMask`:** Calls `P2PPayment.sendDirectPayment(recipient, { value })` in MetaMask, logs a `PENDING` record to `POST /api/transactions`, waits for `tx.wait()`, then updates `POST /api/transactions` with `CONFIRMED` + gas/fee receipt details.
  - **`Edit`:** Returns to the form without sending.
- **Transaction Status Box:** Shows `PENDING` (amber), `CONFIRMED` (green), or `REJECTED`/`FAILED` (rose) with the transaction hash.
- **Pull-Payment Balance Card:**
  - Shows `withdrawableBalance(address)` held for you inside `P2PPayment.sol`.
  - **`Withdraw Funds`:** Calls `P2PPayment.withdraw()` to transfer your accumulated received ETH into your wallet, and records a `WITHDRAWAL` transaction in `POST /api/transactions`.
- **Recent Indexed Transactions Table:**
  - **`Search hash or address...`:** Queries `GET /api/transactions` filtered by your search text.

---

### 2.4 Receive / QR Page (`/receive`)
Used by a **receiver (merchant/payee)** to request payments and accept offline signed vouchers.
- **Panel 1 — Generate Payment Request QR:**
  - **`Requested Amount (ETH)`:** Default `0.05` ETH.
  - **`Generate QR`:** Creates a JSON payload of type `P2P_PAYMENT_REQUEST` containing a random 32-byte `requestId`, your `payee` address, `amountEth`, `chainId`, and `createdAt`, and renders it as a QR code (`<QrCodeView>` with a **`Copy QR Payload`** button).
- **Panel 2 — Scan & Verify Signed Offline Payment:**
  - **`Scan Sender's Signed Payment QR` (`<QrScanner>`):** Supports three input methods: **Camera Scan** (`getUserMedia` + `jsQR`), **Upload QR Image**, or **Paste QR JSON payload + `Load`**.
  - When a `P2P_SIGNED_VOUCHER` QR is loaded, the app:
    1. Checks that `payee` matches your connected address (if connected).
    2. Runs `verifyAuthorizationLocally(auth, signature)` using `ethers.verifyTypedData` (verifies EIP-712 signature, non-zero addresses, positive amount, and expiration timestamp).
    3. Saves the voucher into **IndexedDB** (`saveVoucherUnique`) with `role: "RECEIVER"` and status **`ACCEPTED_OFFLINE`**.
  - Displays an amber warning banner reminding you that `ACCEPTED_OFFLINE` is **provisional** until settled on-chain.

---

### 2.5 Escrow Page (`/escrow`)
Used for conditional payments with a neutral third-party **Arbiter**.
- **Create Escrow Agreement Form:**
  - **`Payee Address`:** Wallet address of the seller/service provider.
  - **`Authorized Arbiter Address`:** Defaults to `deployment.defaultArbiter` (Hardhat Account #2). Must have `ARBITER_ROLE` in `AccessManager.sol` (validated on-chain via `AccessManager.isArbiter`).
  - **`Deadline (Minutes from now)`:** Default `60` minutes. After this time, if funds aren't released, the payer can claim a refund.
  - **`Agreement Terms (Hashed on-chain)`:** Text (default `"Milestone delivery agreement"`) hashed via `ethers.id(...)` (`keccak256`) and stored on-chain as `termsHash`.
  - **`Create Escrow`:** Calls `Escrow.createEscrow(payee, arbiter, deadlineTs, termsHash)` and indexes the new escrow via `POST /api/escrows`.
- **Escrow Withdrawable Balance Card:**
  - Shows `Escrow.withdrawableBalance(address)` (ETH released to you as payee, or refunded to you as payer).
  - **`Withdraw Released / Refunded ETH`:** Calls `Escrow.withdraw()` and logs a `WITHDRAWAL` via `POST /api/transactions`.
- **On-Chain Escrows List:**
  - Each card displays its ID, state badge (`CREATED`, `FUNDED`, `RELEASED`, `DISPUTED`, `REFUNDED`, `CANCELLED`), **`Delivered`** badge (if `delivered === true`), Payer/Payee/Arbiter addresses, Amount, Deadline (with `(Expired)` if past), and role-specific action buttons:
    - **Payer when `CREATED`:** ETH input + **`Fund Escrow`** (`Escrow.fundEscrow`) or **`Cancel`** (`Escrow.cancelEscrow`).
    - **Payee when `FUNDED` and not delivered:** **`Mark Delivered`** (`Escrow.markDelivered`).
    - **Payer when `FUNDED`:** **`Approve & Release Funds`** (`Escrow.releaseFunds` -> `RELEASED`).
    - **Payer or Payee when `FUNDED`:** **`Raise Dispute`** (`Escrow.raiseDispute` -> `DISPUTED`).
    - **Payer when `FUNDED` and past `deadline`:** **`Claim Expired Refund`** (`Escrow.claimRefund` -> `REFUNDED`).
    - **Arbiter when `DISPUTED`:** **`Arbiter: Award to Payee`** (`Escrow.resolveDispute(id, true)`) or **`Arbiter: Refund Payer`** (`Escrow.resolveDispute(id, false)`).
    - **Payer when `DISPUTED` and past `deadline + disputeGracePeriod`:** **`Claim Grace-Period Refund`** (`Escrow.claimRefund`, protecting payers if an arbiter disappears).

---

### 2.6 Offline Pay Page (`/offline`)
Manages pre-funded collateral, offline signing keys, QR voucher creation, and settlement.
- **Top Status Banner:** Shows `"Online — Live Chain Sync Available"` or `"Offline — IndexedDB & QR Mode"`, plus a **Research Security Note** explaining that offline payments are provisional and vulnerable to offline equivocation (double-spending across two offline merchants) without a TEE or locked channels.
- **Panel 1 — Offline Collateral & Scoped Session Signer:**
  - **Cards:** `Available Collateral (Live | Cached)` (reads `OfflinePayment.availableCollateral` online, or IndexedDB `cachedBalances` offline) and `Settled Payee Balance` (`OfflinePayment.withdrawableBalance`).
  - **`Deposit Collateral (ETH)` + `Deposit`:** Calls `OfflinePayment.depositCollateral({ value })` to lock ETH for offline spending.
  - **`Max/Tx (ETH)` + `Max Cumulative` + `Save Limits`:** Calls `OfflinePayment.configureSpendingLimit(maxPerTx, maxCumulative)` to cap risk per voucher and per session.
  - **Session Signer Setup:**
    - **`Session Spending Cap (ETH, 24h)` + `Authorize Offline Key`:** Generates a brand-new ephemeral keypair in the browser (`ethers.Wallet.createRandom()`), registers its public address on-chain via `OfflinePayment.authorizeSessionSigner(address, capWei, expiresAt)`, and saves the temporary private key in IndexedDB (`sessionSigners`). Your main MetaMask key is never exported.
    - **`Revoke Session Key`:** Calls `OfflinePayment.revokeSessionSigner(sessionAddress)` on-chain and deletes it from IndexedDB.
  - **`Withdraw Settled Offline Funds`:** Appears when you have a positive settled payee balance; calls `OfflinePayment.withdraw()`.
- **Panel 2 — Create Signed Offline Authorization QR:**
  - **`Scan Receiver's Request QR`:** Loads `P2P_PAYMENT_REQUEST` QR data into Payee Address, Amount, and Request ID.
  - **`Payee Address` & `Amount (ETH)`:** Target recipient and amount.
  - **`Signing Mechanism` dropdown:**
    - **`Offline Session Key (Offline-Safe)` (`SESSION_SIGNER`):** Signs the EIP-712 typed data locally using the ephemeral IndexedDB key—works even with zero internet and without MetaMask popups.
    - **`MetaMask EIP-712` (`METAMASK`):** Prompts MetaMask (`signer.signTypedData`) to sign the authorization.
  - **`Sign Authorization & Generate QR`:** Creates a `PaymentAuthorization` (24-hour expiry, unique nonce), signs it, saves it in IndexedDB as `SIGNED` (`role: "SENDER"`), and renders a `P2P_SIGNED_VOUCHER` QR code for the receiver to scan.
- **Panel 3 — Offline Vouchers & Synchronization Queue (IndexedDB):**
  - **`Queue & Relay via Backend`:** Sends all `ACCEPTED_OFFLINE` / `PENDING_SYNC` vouchers to `POST /api/offline/submit`, then triggers `POST /api/offline/sync` so the backend **Relayer** submits them to `OfflinePayment.sol` on-chain.
  - **`Settle via MetaMask`:** Directly submits each `ACCEPTED_OFFLINE` / `PENDING_SYNC` voucher from your browser using MetaMask (`OfflinePayment.settlePayment`), checking `isNonceRedeemed` first.
  - **Vouchers Table:** Lists Role (`SENDER`/`RECEIVER`), Payer, Payee, Amount, Status badge (`SIGNED`, `ACCEPTED_OFFLINE`, `PENDING_SYNC`, `SUBMITTED`, `CONFIRMED`, `FAILED`, `REJECTED`, `EXPIRED`), and Details (Tx hash or failure reason).

---

### 2.7 Gas Analytics Page (`/gas`)
- **`Refresh Estimates`:** Reloads live gas recommendation, snapshot history, and Phase 5 benchmark tables.
- **Deadline-Aware Adaptive EIP-1559 Gas Manager:**
  - **`Transaction Urgency`:** `LOW (Defer on high fees)`, `MEDIUM (Balanced)`, or `HIGH (Priority inclusion)`.
  - **`Remaining Deadline (Minutes)`:** If `<= 5` minutes (`300` seconds), the backend automatically escalates urgency to `HIGH`.
  - **`Max Fee Budget (Gwei)`:** Maximum gas price you are willing to pay.
  - **Output Cards:** Displays `Recommended Strategy` (`DEFER`, `SUBMIT_STANDARD`, `SUBMIT_PRIORITY`, or `EXCEEDS_BUDGET`), `Congestion` (`LOW`/`MEDIUM`/`HIGH`), `Current Base Fee`, `Recommended Priority Fee`, `Recommended Max Fee`, and a plain-text `reason`.
- **Benchmark Tables (from `GET /api/gas/benchmarks`):**
  - **Baseline vs. Optimized Contracts:** Compares gas used by `Baseline*.sol` vs. optimized contracts (`P2PPayment.sol`, `Escrow.sol`, `OfflinePayment.sol`).
  - **Batch Settlement Gas Efficiency:** Shows total gas, average gas per payment, and savings vs. single settlement across batch sizes.
- **Recorded Base Fee History (Gwei):** Bar chart of recent `gas_snapshots` stored in SQLite (`GET /api/gas/history`).

---

### 2.8 History Page (`/history`)
- **`Sync Chain Events`:** Calls `POST /api/indexer/sync` to scan `P2PPayment` (`PaymentSent`), `Escrow` (`getEscrow`), and `OfflinePayment` (`OfflinePaymentSettled`) on-chain and update SQLite.
- **`Export CSV`:** Downloads filtered transactions as `transactions.csv` via `GET /api/transactions/export`.
- **Filters:** Search box (hash/address), **Mode** (`All Modes`, `Direct P2P`, `Escrow`, `Offline Settlement`, `Withdrawal`), **Status** (`All Statuses`, `Confirmed`, `Pending`, `Failed`, `Rejected`), and **`My Wallet Only`** checkbox.
- **Transactions Table:** Shows Date, Mode, Sender, Recipient, Amount, Gas Used, Fee (ETH), Status badge, and Tx Hash (links to Sepolia Etherscan when `chain_id === 11155111`).

---

### 2.9 Research Page (`/research`)
Displays measured experimental results from `GET /api/research/results`:
- **Congestion Filter (`LOW Congestion`, `MEDIUM Congestion`, `HIGH Congestion`):** Filters comparative performance of **Models A–D** (`avgGasPerPayment`, `totalFeeEth`, `gasSavingsVsModelAPct`, `avgSettlementDelaySec`, `deadlineMissRatePct`, `successRatePct`).
- **Double-Spend & Replay Experiment Card:** Shows `offlineProvisionalEquivocationAcceptedPct` (honest limitation), `onChainDoubleSpendPreventionPct`, `replayRejectionPct`, and `expiredRejectionPct`.
- **Smart Contract Test Coverage Card:** Shows line coverage per contract (`AccessManager.sol`, `P2PPayment.sol`, `Escrow.sol`, `OfflinePayment.sol`) and overall coverage (`91.0%` lines, `93.24%` statements).

---

## Part 3: Mid-Level Flows (How Things Work Step-by-Step)

### 3.1 Wallet Authentication Flow (Passwordless Login)
1. User clicks **Connect MetaMask** -> `useWallet.tsx` calls `window.ethereum.request({ method: "eth_requestAccounts" })` and wraps it in `ethers.BrowserProvider`.
2. User clicks **Sign Auth Challenge** -> Frontend calls `POST /api/auth/challenge` with `{ address, chainId }`.
3. Backend `AuthService` generates a random 16-byte `nonce`, saves it in SQLite `auth_nonces` with an expiry (`300s`), and returns a human-readable challenge message.
4. MetaMask prompts the user to sign the message (`signer.signMessage`).
5. Frontend sends `{ address, nonce, signature }` to `POST /api/auth/verify`.
6. Backend verifies the signature with `ethers.verifyMessage`, atomically marks `used_at` on the nonce (preventing replay), and returns an **HMAC-SHA256** signed session token (`<payload>.<hmac>`), which the frontend stores in `sessionStorage` (`p2p_payment_auth_token`).

### 3.2 Offline Payment Lifecycle (End-to-End)
1. **Setup (Online):** Payer deposits ETH into `OfflinePayment.sol` (`depositCollateral`), optionally sets `configureSpendingLimit`, and authorizes an ephemeral session key (`authorizeSessionSigner`) stored in IndexedDB (`sessionSigners`).
2. **Request (Offline):** Receiver opens `/receive`, enters amount, and generates a `P2P_PAYMENT_REQUEST` QR.
3. **Sign (Offline):** Payer opens `/offline`, scans the request QR, chooses `SESSION_SIGNER` (or `METAMASK`), signs the **EIP-712** `PaymentAuthorization` struct, and shows the `P2P_SIGNED_VOUCHER` QR.
4. **Accept (Offline):** Receiver scans the `P2P_SIGNED_VOUCHER` QR on `/receive`. Frontend verifies the EIP-712 signature locally (`ethers.verifyTypedData`) and saves it in IndexedDB as `ACCEPTED_OFFLINE` (provisional).
5. **Sync & Settle (Back Online):** Receiver clicks **Queue & Relay via Backend** (or **Settle via MetaMask**).
   - If relayed: `SyncQueueService` checks for duplicate `(payer, nonce, chain_id)` and collateral conflicts, queues the item in SQLite `sync_queue`, and `RelayerService` calls `OfflinePayment.settlePayment` (or `settleBatch` for multiple items).
   - On-chain, `OfflinePayment.sol` checks parameters, chain/contract binding, expiry, nonce unused, signature (payer or active session signer within cap), spending limits, and collateral, then deducts payer collateral and credits `withdrawableBalances[payee]`.
   - If a transient RPC error occurs, `SyncQueueService` retries up to **5 times** with exponential backoff (`5s, 10s, 20s, 40s, ...` capped at `300s`).
6. **Withdraw (Online):** Receiver clicks **Withdraw Settled Offline Funds** to pull ETH from `OfflinePayment.sol` to their wallet.

---

## Part 4: Low-Level Technical Reference

### 4.1 Smart Contracts (`blockchain/contracts/`)
All contracts target Solidity `^0.8.28` with OpenZeppelin `5.x`.

| Contract | Key Responsibilities | Key Functions & Security Patterns |
| :--- | :--- | :--- |
| **`AccessManager.sol`** | Role-Based Access Control (`AccessControl`) & emergency circuit breaker (`Pausable`). | Roles: `DEFAULT_ADMIN_ROLE`, `ARBITER_ROLE`, `RELAYER_ROLE`, `PAUSER_ROLE`. `pause()` / `unpause()` (`onlyRole(PAUSER_ROLE)`). Admins/pausers **cannot** withdraw user funds. |
| **`P2PPayment.sol`** | Direct ETH transfers using pull-payment accounting. | `sendDirectPayment(recipient)` (`whenNotPaused`, credits `_withdrawableBalances[recipient]`, emits `PaymentSent`). `withdraw()` (`nonReentrant`, Checks-Effects-Interactions, works even when paused). |
| **`Escrow.sol`** | State-machine conditional escrow (`CREATED -> FUNDED -> RELEASED / DISPUTED / REFUNDED / CANCELLED`). | `createEscrow`, `fundEscrow`, `cancelEscrow`, `markDelivered`, `releaseFunds`, `raiseDispute`, `resolveDispute` (authorized `arbiter` only), `claimRefund` (after `deadline` in `FUNDED`, or `deadline + disputeGracePeriod` in `DISPUTED`), `withdraw()`. |
| **`OfflinePayment.sol`** | Collateralized EIP-712 offline payment settlement & batching. | `depositCollateral`, `requestCollateralWithdrawal` + `finalizeCollateralWithdrawal` (`WITHDRAWAL_LOCK_PERIOD = 15 minutes` time-lock), `configureSpendingLimit`, `authorizeSessionSigner`, `revokeSessionSigner`, `settlePayment`, `settleBatch` (`MAX_BATCH_SIZE = 50`; invalid items emit `OfflinePaymentRejected` with reason codes `1..7` without reverting valid items). |
| **`baseline/*.sol`** | Unoptimized reference contracts for Phase 5 gas benchmarks. | `BaselineP2PPayment.sol`, `BaselineEscrow.sol`, `BaselineOfflinePayment.sol` (use string `require`s, on-chain history arrays, `memory` params, and no batching). |

### 4.2 Backend Services & SQLite Schema (`backend/src/`)
- **Server (`server.ts`, `app.ts`):** Express app secured with `helmet()`, `cors()`, `express.json({ limit: "1mb" })`, and `apiRateLimiter` (`120` requests/min on `/api`).
- **SQLite Tables (`database/sqlite.ts`):**
  1. `auth_nonces` — single-use sign-in challenges (`nonce`, `address`, `chain_id`, `used_at`).
  2. `transactions` — off-chain index of `DIRECT_P2P`, `ESCROW`, `WITHDRAWAL`, `OFFLINE_SETTLEMENT` txs.
  3. `escrows` — off-chain mirror of `Escrow.sol` agreements keyed by `(escrow_id, chain_id)`.
  4. `offline_authorizations` — signed EIP-712 vouchers (`UNIQUE(payer, nonce, chain_id)`).
  5. `sync_queue` — retry queue (`attempts`, `next_retry_at`, `status`) linked to `offline_authorizations`.
  6. `gas_snapshots` — recorded `base_fee_wei`, `priority_fee_wei`, `congestion_level`.
  7. `experiment_results` — benchmark metrics table.
  8. `sms_messages` — schema for optional Phase 8 SMS integration.
- **API Route Groups:**
  - `/api/health` (`GET /`)
  - `/api/auth` (`POST /challenge`, `POST /verify`, `GET /session`, `POST /logout`)
  - `/api/transactions` (`POST /`, `GET /`, `GET /export`)
  - `/api/escrows` (`POST /`, `GET /`)
  - `/api/offline` (`POST /submit`, `POST /batch`, `POST /sync`, `GET /authorizations`)
  - `/api/indexer` (`POST /sync`)
  - `/api/gas` (`GET /estimate`, `GET /history`, `POST /snapshot`, `POST /schedule-decision`, `GET /benchmarks`)
  - `/api/research` (`GET /results`)
- **Adaptive Algorithms:**
  - **`AdaptiveGasManager` (`gas-manager/adaptiveGasManager.ts`):** Classifies congestion (`LOW` / `MEDIUM` / `HIGH`) against recent median base fees (or `15` / `40` Gwei thresholds), escalates urgency to `HIGH` if `remainingDeadlineSeconds <= 300`, computes EIP-1559 `recommendedPriorityFeeGwei` and `recommendedMaxFeeGwei`, checks `maxFeeBudgetGwei`, and provides `computeReplacementFees` (`15% + 1 wei` bump).
  - **`AdaptiveBatchScheduler` (`batch-manager/adaptiveBatchScheduler.ts`):** Evaluates pending offline vouchers in priority order: `IDLE_NO_PENDING` -> `SETTLE_NOW_URGENT` (deadline `<= 300s`) -> `SETTLE_BATCH_READY` (count `>= 20` or oldest age `>= 180s`) -> `SETTLE_LOW_GAS` (base fee `<= 20` Gwei) -> `WAIT_FOR_BATCH_OR_LOWER_GAS`.

### 4.3 Frontend Internals (`frontend/src/`)
- **`hooks/useWallet.tsx`:** React context wrapping MetaMask EIP-1193 events (`accountsChanged`, `chainChanged`), `ethers.BrowserProvider`, `switchNetwork`, and `authenticateBackend`.
- **`blockchain/contracts.ts` & `deployments.json`:** Contract ABIs and deployed addresses (currently populated for chain `31337`).
- **`offline/eip712.ts`:** EIP-712 domain (`name: "P2POfflinePayment"`, `version: "1"`), `PaymentAuthorization` type definition, `signAuthorizationWithMetaMask`, `signAuthorizationWithSessionKey`, and `verifyAuthorizationLocally`.
- **`offline/db.ts`:** IndexedDB (`chainpay-offline-db`, version `1`) with stores `vouchers`, `cachedBalances`, and `sessionSigners`.
- **`components/QrCodeView.tsx` & `QrScanner.tsx`:** QR PNG generation (`qrcode`) and camera/image/paste decoding (`jsQR`).
- **`services/api.ts`:** Typed `fetch` wrappers for all backend REST endpoints.
