import React, { useCallback, useEffect, useState } from "react";
import { BrowserProvider, Contract, ethers } from "ethers";
import { AlertCircle, ArrowDownToLine, Lock, ShieldAlert } from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import {
  ACCESS_MANAGER_ABI,
  ESCROW_ABI,
  ESCROW_STATE_LABELS,
  getDeploymentForChain,
} from "../blockchain/contracts";
import { recordEscrow, recordTransaction } from "../services/api";
import { formatAddress, getFriendlyWalletError } from "../utils/walletErrors";

interface EscrowItem {
  id: number;
  payer: string;
  payee: string;
  arbiter: string;
  amountWei: bigint;
  createdAt: number;
  deadline: number;
  delivered: boolean;
  stateIndex: number;
  stateLabel: string;
}

export const EscrowPage: React.FC = () => {
  const { isConnected, address, chainId, refreshBalance } = useWallet();
  const deployment = getDeploymentForChain(chainId);

  const [payee, setPayee] = useState("");
  const [arbiter, setArbiter] = useState(deployment?.defaultArbiter ?? "");
  const [deadlineMinutes, setDeadlineMinutes] = useState("60");
  const [terms, setTerms] = useState("Milestone delivery agreement");

  const [escrows, setEscrows] = useState<EscrowItem[]>([]);
  const [fundAmounts, setFundAmounts] = useState<Record<number, string>>({});
  const [withdrawableWei, setWithdrawableWei] = useState<bigint>(0n);
  const [gracePeriod, setGracePeriod] = useState<number>(7 * 24 * 3600);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (deployment?.defaultArbiter && !arbiter) {
      setArbiter(deployment.defaultArbiter);
    }
  }, [deployment, arbiter]);

  const loadEscrows = useCallback(async () => {
    if (!window.ethereum || !deployment) return;
    try {
      const provider = new BrowserProvider(window.ethereum);
      const escrowContract = new Contract(deployment.contracts.Escrow, ESCROW_ABI, provider);
      const [total, gp] = await Promise.all([
        escrowContract.totalEscrows() as Promise<bigint>,
        escrowContract.disputeGracePeriod() as Promise<bigint>,
      ]);
      setGracePeriod(Number(gp));

      if (address) {
        const bal = (await escrowContract.withdrawableBalance(address)) as bigint;
        setWithdrawableWei(bal);
      }

      const items: EscrowItem[] = [];
      for (let i = Number(total); i >= 1; i--) {
        const raw = await escrowContract.getEscrow(i);
        const stateIdx = Number(raw.state);
        items.push({
          id: Number(raw.id),
          payer: raw.payer,
          payee: raw.payee,
          arbiter: raw.arbiter,
          amountWei: raw.amount as bigint,
          createdAt: Number(raw.createdAt),
          deadline: Number(raw.deadline),
          delivered: Boolean(raw.delivered),
          stateIndex: stateIdx,
          stateLabel: ESCROW_STATE_LABELS[stateIdx] ?? "UNKNOWN",
        });
      }
      setEscrows(items);
    } catch {
      // Ignore if node offline or contract not deployed
    }
  }, [address, deployment]);

  useEffect(() => {
    void loadEscrows();
  }, [loadEscrows]);

  const handleCreateEscrow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.ethereum || !deployment || !address || !chainId) return;
    setError(null);
    setStatusMsg(null);

    if (!ethers.isAddress(payee) || !ethers.isAddress(arbiter)) {
      setError("Enter valid Ethereum addresses for both Payee and Arbiter.");
      return;
    }
    const mins = Number(deadlineMinutes);
    if (!Number.isFinite(mins) || mins <= 0) {
      setError("Deadline must be greater than 0 minutes.");
      return;
    }

    setBusy(true);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const accessManager = new Contract(
        deployment.contracts.AccessManager,
        ACCESS_MANAGER_ABI,
        provider
      );
      const isArbiter = (await accessManager.isArbiter(arbiter)) as boolean;
      if (!isArbiter) {
        setError(
          `Address ${arbiter} does not hold ARBITER_ROLE in AccessManager. Use the pre-authorized arbiter (${deployment.defaultArbiter}).`
        );
        setBusy(false);
        return;
      }

      const signer = await provider.getSigner();
      const escrowContract = new Contract(deployment.contracts.Escrow, ESCROW_ABI, signer);
      const block = await provider.getBlock("latest");
      const deadlineTs = BigInt((block?.timestamp ?? Math.floor(Date.now() / 1000)) + mins * 60);
      const termsHash = ethers.id(terms || "Standard P2P Escrow");

      const tx = await escrowContract.createEscrow(payee, arbiter, deadlineTs, termsHash);
      const receipt = await tx.wait();
      const total = (await escrowContract.totalEscrows()) as bigint;
      const created = await escrowContract.getEscrow(total);

      await recordEscrow({
        escrowId: Number(created.id),
        chainId,
        payer: created.payer,
        payee: created.payee,
        arbiter: created.arbiter,
        amountWei: (created.amount as bigint).toString(),
        state: ESCROW_STATE_LABELS[Number(created.state)] ?? "CREATED",
        delivered: Boolean(created.delivered),
        createdAt: Number(created.createdAt),
        deadline: Number(created.deadline),
        txHash: receipt?.hash,
      }).catch(() => undefined);

      setStatusMsg(`Escrow #${created.id.toString()} created. Next: Fund it as Payer.`);
      setPayee("");
      await loadEscrows();
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const runEscrowAction = async (
    item: EscrowItem,
    action: "fund" | "cancel" | "deliver" | "release" | "dispute" | "resolvePayee" | "resolvePayer" | "refund"
  ) => {
    if (!window.ethereum || !deployment || !address || !chainId) return;
    setError(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const escrowContract = new Contract(deployment.contracts.Escrow, ESCROW_ABI, signer);

      let tx;
      if (action === "fund") {
        const ethStr = fundAmounts[item.id] || "0.5";
        const val = ethers.parseEther(ethStr);
        tx = await escrowContract.fundEscrow(item.id, { value: val });
      } else if (action === "cancel") {
        tx = await escrowContract.cancelEscrow(item.id);
      } else if (action === "deliver") {
        tx = await escrowContract.markDelivered(item.id);
      } else if (action === "release") {
        tx = await escrowContract.releaseFunds(item.id);
      } else if (action === "dispute") {
        tx = await escrowContract.raiseDispute(item.id);
      } else if (action === "resolvePayee") {
        tx = await escrowContract.resolveDispute(item.id, true);
      } else if (action === "resolvePayer") {
        tx = await escrowContract.resolveDispute(item.id, false);
      } else {
        tx = await escrowContract.claimRefund(item.id);
      }

      const receipt = await tx.wait();
      const updated = await escrowContract.getEscrow(item.id);

      await recordEscrow({
        escrowId: Number(updated.id),
        chainId,
        payer: updated.payer,
        payee: updated.payee,
        arbiter: updated.arbiter,
        amountWei: (updated.amount as bigint).toString(),
        state: ESCROW_STATE_LABELS[Number(updated.state)] ?? "CREATED",
        delivered: Boolean(updated.delivered),
        createdAt: Number(updated.createdAt),
        deadline: Number(updated.deadline),
        txHash: receipt?.hash,
      }).catch(() => undefined);

      if (action === "fund") {
        await recordTransaction({
          txHash: tx.hash,
          paymentMode: "ESCROW",
          sender: address,
          recipient: deployment.contracts.Escrow,
          amountWei: (updated.amount as bigint).toString(),
          status: receipt?.status === 1 ? "CONFIRMED" : "FAILED",
          chainId,
          blockNumber: receipt?.blockNumber,
          gasUsed: receipt?.gasUsed?.toString(),
          confirmedAt: Math.floor(Date.now() / 1000),
        }).catch(() => undefined);
      }

      setStatusMsg(`Escrow #${item.id} updated (${ESCROW_STATE_LABELS[Number(updated.state)]}).`);
      await Promise.all([loadEscrows(), refreshBalance()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawEscrow = async () => {
    if (!window.ethereum || !deployment || !address || !chainId || withdrawableWei === 0n) return;
    setBusy(true);
    setError(null);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const escrowContract = new Contract(deployment.contracts.Escrow, ESCROW_ABI, signer);
      const tx = await escrowContract.withdraw();
      const receipt = await tx.wait();

      await recordTransaction({
        txHash: tx.hash,
        paymentMode: "WITHDRAWAL",
        sender: deployment.contracts.Escrow,
        recipient: address,
        amountWei: withdrawableWei.toString(),
        status: receipt?.status === 1 ? "CONFIRMED" : "FAILED",
        chainId,
        blockNumber: receipt?.blockNumber,
        gasUsed: receipt?.gasUsed?.toString(),
        confirmedAt: Math.floor(Date.now() / 1000),
      }).catch(() => undefined);

      setStatusMsg("Escrow funds withdrawn to your wallet.");
      await Promise.all([loadEscrows(), refreshBalance()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Smart Contract Escrow</h1>
        <p className="text-sm text-slate-500 mt-1">
          Conditional payments locked in <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">Escrow.sol</code>{" "}
          with delivery tracking, authorized arbiter dispute resolution, and deadline refunds.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {statusMsg && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={(e) => void handleCreateEscrow(e)}
          className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Lock className="h-4 w-4 text-indigo-600" />
            Create Escrow Agreement
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payee Address
              </label>
              <input
                type="text"
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Authorized Arbiter Address
              </label>
              <input
                type="text"
                value={arbiter}
                onChange={(e) => setArbiter(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Deadline (Minutes from now)
              </label>
              <input
                type="number"
                min="1"
                value={deadlineMinutes}
                onChange={(e) => setDeadlineMinutes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Agreement Terms (Hashed on-chain)
              </label>
              <input
                type="text"
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!isConnected || busy || !deployment}
            className="px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            Create Escrow
          </button>
        </form>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
            Escrow Withdrawable Balance
          </h2>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
            <p className="text-xs text-slate-500">Ready to Withdraw</p>
            <p className="text-2xl font-semibold text-slate-900 mt-1">
              {Number(ethers.formatEther(withdrawableWei)).toFixed(4)} ETH
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleWithdrawEscrow()}
            disabled={!isConnected || busy || withdrawableWei === 0n}
            className="w-full px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            Withdraw Released / Refunded ETH
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">On-Chain Escrows</h2>
        {escrows.length === 0 ? (
          <p className="text-sm text-slate-500">No escrows found on this network yet.</p>
        ) : (
          <div className="space-y-3">
            {escrows.map((item) => {
              const userAddr = address ? ethers.getAddress(address) : "";
              const isPayer = userAddr === ethers.getAddress(item.payer);
              const isPayee = userAddr === ethers.getAddress(item.payee);
              const isArbiter = userAddr === ethers.getAddress(item.arbiter);
              const isExpired = nowSec > item.deadline;
              const isDisputeExpired = nowSec > item.deadline + gracePeriod;

              return (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900">
                        Escrow #{item.id}
                      </span>
                      <span className="px-2 py-0.5 rounded text-xs font-semibold bg-indigo-100 text-indigo-800">
                        {item.stateLabel}
                      </span>
                      {item.delivered && (
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-emerald-100 text-emerald-800">
                          Delivered
                        </span>
                      )}
                    </div>
                    <span className="text-sm font-semibold text-slate-900">
                      {ethers.formatEther(item.amountWei)} ETH
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600">
                    <div>Payer: <span className="font-mono">{formatAddress(item.payer)}</span></div>
                    <div>Payee: <span className="font-mono">{formatAddress(item.payee)}</span></div>
                    <div>Arbiter: <span className="font-mono">{formatAddress(item.arbiter)}</span></div>
                  </div>
                  <div className="text-xs text-slate-500">
                    Deadline: {new Date(item.deadline * 1000).toLocaleString()}
                    {isExpired ? " (Expired)" : ""}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {item.stateLabel === "CREATED" && isPayer && (
                      <>
                        <input
                          type="number"
                          step="0.01"
                          min="0.0001"
                          placeholder="ETH amount"
                          value={fundAmounts[item.id] ?? "0.5"}
                          onChange={(e) =>
                            setFundAmounts((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="w-28 rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runEscrowAction(item, "fund")}
                          className="px-3 py-1.5 rounded bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                        >
                          Fund Escrow
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runEscrowAction(item, "cancel")}
                          className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-medium text-slate-700"
                        >
                          Cancel
                        </button>
                      </>
                    )}

                    {item.stateLabel === "FUNDED" && isPayee && !item.delivered && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runEscrowAction(item, "deliver")}
                        className="px-3 py-1.5 rounded bg-slate-800 text-white text-xs font-medium"
                      >
                        Mark Delivered
                      </button>
                    )}

                    {item.stateLabel === "FUNDED" && isPayer && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runEscrowAction(item, "release")}
                        className="px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-medium"
                      >
                        Approve &amp; Release Funds
                      </button>
                    )}

                    {item.stateLabel === "FUNDED" && (isPayer || isPayee) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runEscrowAction(item, "dispute")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-amber-600 text-white text-xs font-medium"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Raise Dispute
                      </button>
                    )}

                    {item.stateLabel === "FUNDED" && isPayer && isExpired && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runEscrowAction(item, "refund")}
                        className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-medium"
                      >
                        Claim Expired Refund
                      </button>
                    )}

                    {item.stateLabel === "DISPUTED" && isArbiter && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runEscrowAction(item, "resolvePayee")}
                          className="px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-medium"
                        >
                          Arbiter: Award to Payee
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runEscrowAction(item, "resolvePayer")}
                          className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-medium"
                        >
                          Arbiter: Refund Payer
                        </button>
                      </>
                    )}

                    {item.stateLabel === "DISPUTED" && isPayer && isDisputeExpired && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runEscrowAction(item, "refund")}
                        className="px-3 py-1.5 rounded bg-rose-600 text-white text-xs font-medium"
                      >
                        Claim Grace-Period Refund
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
