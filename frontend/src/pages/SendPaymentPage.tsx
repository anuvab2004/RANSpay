import React, { useCallback, useEffect, useState } from "react";
import { BrowserProvider, Contract, ethers } from "ethers";
import jsQR from "jsqr";
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  QrCode,
  Search,
  Send,
} from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import { getDeploymentForChain, P2P_PAYMENT_ABI } from "../blockchain/contracts";
import {
  fetchTransactions,
  recordTransaction,
  type IndexedTransaction,
} from "../services/api";
import { formatAddress, getFriendlyWalletError } from "../utils/walletErrors";

type TxUiStatus = "IDLE" | "REVIEW" | "PENDING" | "CONFIRMED" | "REJECTED" | "FAILED";

export const SendPaymentPage: React.FC = () => {
  const { isConnected, address, balanceEth, chainId, refreshBalance } = useWallet();
  const deployment = getDeploymentForChain(chainId);

  const [recipient, setRecipient] = useState("");
  const [amountEth, setAmountEth] = useState("");
  const [estimatedFeeEth, setEstimatedFeeEth] = useState<string | null>(null);
  const [txStatus, setTxStatus] = useState<TxUiStatus>("IDLE");
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [withdrawableWei, setWithdrawableWei] = useState<bigint>(0n);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [history, setHistory] = useState<IndexedTransaction[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const loadOnChainAndHistory = useCallback(async () => {
    if (!window.ethereum || !address || !chainId || !deployment) return;
    try {
      const provider = new BrowserProvider(window.ethereum);
      const p2p = new Contract(deployment.contracts.P2PPayment, P2P_PAYMENT_ABI, provider);
      const bal = (await p2p.withdrawableBalance(address)) as bigint;
      setWithdrawableWei(bal);
    } catch {
      // Contract may not be deployed on active RPC node yet
    }
    try {
      const res = await fetchTransactions({
        address,
        chainId,
        search: searchQuery || undefined,
      });
      setHistory(res.transactions);
    } catch {
      // Backend optional for on-chain reads
    }
  }, [address, chainId, deployment, searchQuery]);

  useEffect(() => {
    void loadOnChainAndHistory();
  }, [loadOnChainAndHistory]);

  const validateInputs = (): string | null => {
    if (!isConnected || !address) return "Connect your MetaMask wallet first.";
    if (!deployment) {
      return "P2PPayment contract is not deployed for the current chain. Switch to Hardhat (31337) or deploy contracts.";
    }
    if (!ethers.isAddress(recipient)) return "Enter a valid Ethereum recipient address.";
    if (ethers.getAddress(recipient) === ethers.getAddress(address)) {
      return "Self-payment is not allowed.";
    }
    const parsed = Number(amountEth);
    if (!amountEth || !Number.isFinite(parsed) || parsed <= 0) {
      return "Enter a valid ETH amount greater than 0.";
    }
    const balanceNum = Number(balanceEth || "0");
    if (parsed > balanceNum) {
      return `Insufficient wallet balance (${balanceNum.toFixed(4)} ETH available).`;
    }
    return null;
  };

  const handleQrFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (!code) {
        setError("No QR code detected in the uploaded image.");
        return;
      }
      const raw = code.data.replace(/^ethereum:/i, "").split("@")[0].split("?")[0].trim();
      if (!ethers.isAddress(raw)) {
        setError(`QR code does not contain a valid Ethereum address: ${code.data}`);
        return;
      }
      setRecipient(ethers.getAddress(raw));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read QR image.");
    }
  };

  const handleReviewPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const validationErr = validateInputs();
    if (validationErr) {
      setError(validationErr);
      return;
    }
    if (!window.ethereum || !deployment) return;

    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const p2p = new Contract(deployment.contracts.P2PPayment, P2P_PAYMENT_ABI, signer);
      const valueWei = ethers.parseEther(amountEth);
      const [gasEstimate, feeData] = await Promise.all([
        p2p.sendDirectPayment.estimateGas(recipient, { value: valueWei }),
        provider.getFeeData(),
      ]);
      const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice ?? 0n;
      setEstimatedFeeEth(ethers.formatEther(gasEstimate * gasPrice));
      setTxStatus("REVIEW");
    } catch (err) {
      setError(getFriendlyWalletError(err));
    }
  };

  const handleConfirmSend = async () => {
    if (!window.ethereum || !deployment || !address || !chainId) return;
    setError(null);
    setTxStatus("PENDING");
    setTxHash(null);

    const valueWei = ethers.parseEther(amountEth);
    const normalizedRecipient = ethers.getAddress(recipient);

    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const p2p = new Contract(deployment.contracts.P2PPayment, P2P_PAYMENT_ABI, signer);

      const tx = await p2p.sendDirectPayment(normalizedRecipient, { value: valueWei });
      setTxHash(tx.hash);

      await recordTransaction({
        txHash: tx.hash,
        paymentMode: "DIRECT_P2P",
        sender: address,
        recipient: normalizedRecipient,
        amountWei: valueWei.toString(),
        status: "PENDING",
        chainId,
      }).catch(() => undefined);

      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) {
        setTxStatus("FAILED");
        return;
      }

      const gasUsed = receipt.gasUsed as bigint;
      const effPrice = (receipt.gasPrice ?? 0n) as bigint;

      await recordTransaction({
        txHash: tx.hash,
        paymentMode: "DIRECT_P2P",
        sender: address,
        recipient: normalizedRecipient,
        amountWei: valueWei.toString(),
        status: "CONFIRMED",
        chainId,
        blockNumber: receipt.blockNumber,
        gasUsed: gasUsed.toString(),
        effectiveGasPrice: effPrice.toString(),
        feeWei: (gasUsed * effPrice).toString(),
        confirmedAt: Math.floor(Date.now() / 1000),
      }).catch(() => undefined);

      setTxStatus("CONFIRMED");
      setAmountEth("");
      await Promise.all([refreshBalance(), loadOnChainAndHistory()]);
    } catch (err) {
      const msg = getFriendlyWalletError(err);
      setError(msg);
      const code = (err as { code?: number | string })?.code;
      setTxStatus(code === 4001 || code === "ACTION_REJECTED" ? "REJECTED" : "FAILED");
    }
  };

  const handleWithdraw = async () => {
    if (!window.ethereum || !deployment || !address || !chainId || withdrawableWei === 0n) return;
    setIsWithdrawing(true);
    setError(null);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const p2p = new Contract(deployment.contracts.P2PPayment, P2P_PAYMENT_ABI, signer);
      const tx = await p2p.withdraw();
      const receipt = await tx.wait();

      await recordTransaction({
        txHash: tx.hash,
        paymentMode: "WITHDRAWAL",
        sender: deployment.contracts.P2PPayment,
        recipient: address,
        amountWei: withdrawableWei.toString(),
        status: receipt?.status === 1 ? "CONFIRMED" : "FAILED",
        chainId,
        blockNumber: receipt?.blockNumber,
        gasUsed: receipt?.gasUsed?.toString(),
        confirmedAt: Math.floor(Date.now() / 1000),
      }).catch(() => undefined);

      await Promise.all([refreshBalance(), loadOnChainAndHistory()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setIsWithdrawing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Direct P2P Payment</h1>
        <p className="text-sm text-slate-500 mt-1">
          Send ETH through <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">P2PPayment.sol</code>{" "}
          with pull-payment withdrawal security and live EIP-1559 fee estimation.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Send className="h-4 w-4 text-indigo-600" />
            Send Direct ETH Payment
          </h2>

          {txStatus === "REVIEW" ? (
            <div className="space-y-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
              <h3 className="text-sm font-semibold text-slate-900">Review Payment</h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Recipient</span>
                  <span className="font-mono text-slate-900">{recipient}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Amount</span>
                  <span className="font-semibold text-slate-900">{amountEth} ETH</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Estimated Max Network Fee</span>
                  <span className="text-slate-700">{estimatedFeeEth ?? "0.0000"} ETH</span>
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmSend()}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
                >
                  Confirm &amp; Sign in MetaMask
                </button>
                <button
                  type="button"
                  onClick={() => setTxStatus("IDLE")}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-white"
                >
                  Edit
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleReviewPayment(e)} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Recipient Ethereum Address
                  </label>
                  <label className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer">
                    <QrCode className="h-3.5 w-3.5" />
                    Scan QR Image
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleQrFileUpload(e)}
                      className="hidden"
                    />
                  </label>
                </div>
                <input
                  type="text"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="0x..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (ETH)
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={amountEth}
                  onChange={(e) => setAmountEth(e.target.value)}
                  placeholder="0.10"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={!isConnected || txStatus === "PENDING"}
                className="px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                {txStatus === "PENDING" ? "Submitting Transaction..." : "Estimate Fee & Review"}
              </button>
            </form>
          )}

          {txStatus !== "IDLE" && txStatus !== "REVIEW" && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700">Transaction Status</span>
                <span
                  className={`px-2 py-0.5 rounded text-xs font-semibold ${
                    txStatus === "CONFIRMED"
                      ? "bg-emerald-100 text-emerald-800"
                      : txStatus === "PENDING"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-rose-100 text-rose-800"
                  }`}
                >
                  {txStatus}
                </span>
              </div>
              {txHash && (
                <p className="text-xs font-mono text-slate-600 break-all">Hash: {txHash}</p>
              )}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
            Pull-Payment Balance
          </h2>
          <p className="text-xs text-slate-500">
            Incoming direct payments are credited to your secure pull-payment balance inside{" "}
            <code className="bg-slate-100 px-1 rounded">P2PPayment.sol</code>.
          </p>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
            <p className="text-xs text-slate-500">Withdrawable ETH</p>
            <p className="text-2xl font-semibold text-slate-900 mt-1">
              {Number(ethers.formatEther(withdrawableWei)).toFixed(4)} ETH
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleWithdraw()}
            disabled={!isConnected || withdrawableWei === 0n || isWithdrawing}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {isWithdrawing ? "Withdrawing..." : "Withdraw Funds"}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">Recent Indexed Transactions</h2>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search hash or address..."
              className="pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        {history.length === 0 ? (
          <p className="text-sm text-slate-500">No indexed transactions for this account yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Mode</th>
                  <th className="py-2 pr-4">From</th>
                  <th className="py-2 pr-4">To</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((tx) => (
                  <tr key={tx.tx_hash}>
                    <td className="py-2.5 pr-4 text-xs font-medium text-slate-700">
                      {tx.payment_mode}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs">{formatAddress(tx.sender)}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs">{formatAddress(tx.recipient)}</td>
                    <td className="py-2.5 pr-4 font-medium">
                      {Number(ethers.formatEther(tx.amount_wei)).toFixed(4)} ETH
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-800">
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-2.5 font-mono text-xs text-slate-500">
                      {formatAddress(tx.tx_hash)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
