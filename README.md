# Secure Blockchain-Based Peer-to-Peer Payment System Using Smart Contracts

A modular, non-custodial Ethereum P2P payment application supporting **Online Direct Payments**, **Smart Contract Escrow**, and **Offline QR-Based Payments with Delayed Batch Settlement**, built for academic research and zero-cost local/testnet evaluation.

## Project Structure

```text
.
├── blockchain/     # Hardhat, Solidity contracts, tests, deployment & gas tools
├── backend/        # Node.js, Express, SQLite off-chain index, auth, relayer & gas manager
├── frontend/       # React, TypeScript, Vite, Tailwind CSS, PWA & MetaMask integration
├── research/       # Controlled experiments, benchmarks, datasets, results & graphs
├── docs/           # Architecture, security analysis, API specs, user & viva guides
├── PROGRESS.md     # Phase-by-phase implementation checklist
└── .env.example    # Environment configuration template (no secrets committed)
```

## Quick Start (Phase 1)

1. Install dependencies from the repository root:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` (and optionally `backend/.env` / `blockchain/.env` if running commands inside sub-workspaces).
3. Start the local Hardhat Ethereum node:
   ```bash
   npm run dev:chain
   ```
4. Start the Express + SQLite backend (`http://localhost:4000`):
   ```bash
   npm run dev:backend
   ```
5. Start the React + Vite frontend (`http://localhost:5173`):
   ```bash
   npm run dev:frontend
   ```
6. Run smart contract and backend tests:
   ```bash
   npm test
   ```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete system design, smart contract interfaces, security assumptions, and [PROGRESS.md](PROGRESS.md) for phase status.
