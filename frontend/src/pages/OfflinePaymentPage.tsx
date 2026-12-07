import React, { useCallback, useEffect, useState } from "react";
import { BrowserProvider, Contract, ethers } from "ethers";
import {
  AlertCircle,
  ArrowDownToLine,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import { getDeploymentForChain, OFFLINE_PAYMENT_ABI } from "../blockchain/contracts";
import {
  buildVoucherId,
  deleteSessionSigner,
  getAllVouchers,
  getCachedBalance,
  getSessionSigner,
  saveCachedBalance,
  saveSessionSigner,
  saveVoucherUnique,
  updateVoucher,
  type CachedBalanceRecord,
  type OfflineVoucherRecord,
  type SerializedPaymentAuthorization,
  type SessionSignerRecord,
} from "../offline/db";
import {
  signAuthorizationWithMetaMask,
  signAuthorizationWithSessionKey,
  type PaymentRequestQr,
  type SignedVoucherQr,
} from "../offline/eip712";
import { QrCodeView } from "../components/QrCodeView";
import { QrScanner } from "../components/QrScanner";
import {
  recordTransaction,
  submitOfflineToRelayer,
  triggerBackendOfflineSync,
} from "../services/api";
import { formatAddress, getFriendlyWalletError } from "../utils/walletErrors";

export const OfflinePaymentPage: React.FC = () => {
  const { isConnected, address, balanceEth, chainId, refreshBalance } = useWallet();
  const activeChainId = chainId ?? 31337;
  const deployment = getDeploymentForChain(activeChainId);
  const offlineContractAddr = deployment?.contracts.OfflinePayment ?? "";

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [cachedInfo, setCachedInfo] = useState<CachedBalanceRecord | null>(null);
  const [liveCollateralEth, setLiveCollateralEth] = useState<string | null>(null);
  const [liveWithdrawableEth, setLiveWithdrawableEth] = useState<string>("0");
  const [sessionRecord, setSessionRecord] = useState<SessionSignerRecord | null>(null);

  const [depositEth, setDepositEth] = useState("0.5");
  const [maxPerTxEth, setMaxPerTxEth] = useState("0.25");
  const [maxCumulativeEth, setMaxCumulativeEth] = useState("1.0");
  const [sessionCapEth, setSessionCapEth] = useState("0.5");

  const [payeeInput, setPayeeInput] = useState("");
  const [amountInput, setAmountInput] = useState("0.05");
  const [requestIdInput, setRequestIdInput] = useState(() =>
    ethers.hexlify(ethers.randomBytes(32))
  );
  const [signingMode, setSigningMode] = useState<"SESSION_SIGNER" | "METAMASK">(
    "SESSION_SIGNER"
  );
  const [generatedVoucherQr, setGeneratedVoucherQr] = useState<string>("");

  const [vouchers, setVouchers] = useState<OfflineVoucherRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const loadLocalAndChainState = useCallback(async () => {
    const all = await getAllVouchers();
    const now = Math.floor(Date.now() / 1000);
    // Mark locally expired provisional vouchers
    const normalized = await Promise.all(
      all.map(async (v) => {
        if (
          (v.status === "SIGNED" || v.status === "ACCEPTED_OFFLINE") &&
          now > v.auth.expiresAt
        ) {
          const updated: OfflineVoucherRecord = {
            ...v,
            status: "EXPIRED",
            failureReason: "Authorization expired before settlement",
            updatedAt: now,
          };
          await updateVoucher(updated);
          return updated;
        }
        return v;
      })
    );
    setVouchers(normalized);

    if (address) {
      const [cached, session] = await Promise.all([
        getCachedBalance(activeChainId, address),
        getSessionSigner(activeChainId, address),
      ]);
      if (cached) setCachedInfo(cached);
      setSessionRecord(session ?? null);
    }

    if (isOnline && window.ethereum && address && offlineContractAddr) {
      try {
        const provider = new BrowserProvider(window.ethereum);
        const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, provider);
        const [col, withdrawable, policy] = await Promise.all([
          contract.availableCollateral(address) as Promise<bigint>,
          contract.withdrawableBalance(address) as Promise<bigint>,
          contract.getSpendingPolicy(address),
        ]);

        const colEth = ethers.formatEther(col);
        const wdEth = ethers.formatEther(withdrawable);
        setLiveCollateralEth(colEth);
        setLiveWithdrawableEth(wdEth);

        const cacheEntry: CachedBalanceRecord = {
          key: `${activeChainId}:${address.toLowerCase()}`,
          chainId: activeChainId,
          address,
          walletBalanceEth: balanceEth ?? "0",
          collateralEth: colEth,
          withdrawableOfflineEth: wdEth,
          maxPerTxEth: ethers.formatEther(policy.maxPerTx as bigint),
          maxCumulativeEth: ethers.formatEther(policy.maxCumulativeOffline as bigint),
          cumulativeSpentEth: ethers.formatEther(policy.cumulativeSpent as bigint),
          cachedAt: Math.floor(Date.now() / 1000),
        };
        await saveCachedBalance(cacheEntry);
        setCachedInfo(cacheEntry);
      } catch {
        setLiveCollateralEth(null);
      }
    } else {
      setLiveCollateralEth(null);
    }
  }, [address, activeChainId, balanceEth, isOnline, offlineContractAddr]);

  useEffect(() => {
    void loadLocalAndChainState();
  }, [loadLocalAndChainState]);

  const handleDepositCollateral = async () => {
    if (!window.ethereum || !offlineContractAddr) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);
      const tx = await contract.depositCollateral({ value: ethers.parseEther(depositEth) });
      await tx.wait();
      setNotice(`Deposited ${depositEth} ETH into OfflinePayment collateral.`);
      await Promise.all([refreshBalance(), loadLocalAndChainState()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfigureLimits = async () => {
    if (!window.ethereum || !offlineContractAddr) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);
      const tx = await contract.configureSpendingLimit(
        ethers.parseEther(maxPerTxEth || "0"),
        ethers.parseEther(maxCumulativeEth || "0")
      );
      await tx.wait();
      setNotice("Offline spending limits updated on-chain.");
      await loadLocalAndChainState();
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizeSessionSigner = async () => {
    if (!window.ethereum || !offlineContractAddr || !address) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const ephemeral = ethers.Wallet.createRandom();
      const capWei = ethers.parseEther(sessionCapEth || "0.5");
      const expiresAt = Math.floor(Date.now() / 1000) + 24 * 3600;

      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);
      const tx = await contract.authorizeSessionSigner(ephemeral.address, capWei, expiresAt);
      await tx.wait();

      const rec: SessionSignerRecord = {
        key: `${activeChainId}:${address.toLowerCase()}`,
        chainId: activeChainId,
        payer: address,
        sessionAddress: ephemeral.address,
        privateKey: ephemeral.privateKey,
        spendingCapWei: capWei.toString(),
        expiresAt,
        createdAt: Math.floor(Date.now() / 1000),
      };
      await saveSessionSigner(rec);
      setSessionRecord(rec);
      setNotice(
        `Authorized scoped offline session signer ${formatAddress(ephemeral.address)} (Cap: ${sessionCapEth} ETH, 24h). Main MetaMask key was never exported.`
      );
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSessionSigner = async () => {
    if (!window.ethereum || !offlineContractAddr || !address || !sessionRecord) return;
    setBusy(true);
    setError(null);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);
      const tx = await contract.revokeSessionSigner(sessionRecord.sessionAddress);
      await tx.wait();
      await deleteSessionSigner(activeChainId, address);
      setSessionRecord(null);
      setNotice("Offline session signer revoked on-chain and removed from IndexedDB.");
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLoadRequestQr = (raw: string) => {
    setError(null);
    try {
      const parsed = JSON.parse(raw) as PaymentRequestQr;
      if (parsed.type !== "P2P_PAYMENT_REQUEST") {
        setError("Scanned QR is not a P2P payment request.");
        return;
      }
      setPayeeInput(parsed.payee);
      setAmountInput(parsed.amountEth);
      setRequestIdInput(parsed.requestId);
      setNotice("Loaded payment request QR. Review and sign below.");
    } catch {
      setError("Invalid QR payload JSON.");
    }
  };

  const handleSignOfflinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const payerAddr = address ?? cachedInfo?.address;
    if (!payerAddr) {
      setError("Connect your wallet once while online before signing offline payments.");
      return;
    }
    if (!offlineContractAddr) {
      setError("OfflinePayment contract address is missing for this network.");
      return;
    }
    if (!ethers.isAddress(payeeInput)) {
      setError("Enter a valid payee address.");
      return;
    }
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError("Enter a valid positive ETH amount.");
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const nonce = `${now}${Math.floor(Math.random() * 10000)}`;
    const auth: SerializedPaymentAuthorization = {
      payer: ethers.getAddress(payerAddr),
      payee: ethers.getAddress(payeeInput),
      amountWei: ethers.parseEther(amountInput).toString(),
      nonce,
      requestId: requestIdInput.startsWith("0x")
        ? requestIdInput
        : ethers.id(requestIdInput),
      issuedAt: now,
      expiresAt: now + 24 * 3600,
      chainId: activeChainId,
      verifyingContract: offlineContractAddr,
    };

    try {
      let signature: string;
      let signerAddress: string;
      let usedMode: "METAMASK" | "SESSION_SIGNER" = signingMode;

      if (signingMode === "SESSION_SIGNER") {
        if (!sessionRecord || now > sessionRecord.expiresAt) {
          setError(
            "No active offline session signer found. Authorize one while online, or switch to MetaMask signing."
          );
          return;
        }
        signature = await signAuthorizationWithSessionKey(sessionRecord.privateKey, auth);
        signerAddress = sessionRecord.sessionAddress;
      } else {
        if (!window.ethereum) {
          setError("MetaMask unavailable. Use the pre-authorized Offline Session Signer.");
          return;
        }
        const provider = new BrowserProvider(window.ethereum);
        const signer = await provider.getSigner();
        signature = await signAuthorizationWithMetaMask(signer, auth);
        signerAddress = await signer.getAddress();
        usedMode = "METAMASK";
      }

      const voucher: OfflineVoucherRecord = {
        id: buildVoucherId(activeChainId, auth.payer, auth.nonce),
        role: "SENDER",
        status: "SIGNED",
        auth,
        signature,
        signedBy: usedMode,
        signerAddress,
        createdAt: now,
        updatedAt: now,
      };
      await saveVoucherUnique(voucher);

      const qrPayload: SignedVoucherQr = {
        type: "P2P_SIGNED_VOUCHER",
        auth,
        signature,
        signedBy: usedMode,
        signerAddress,
      };
      setGeneratedVoucherQr(JSON.stringify(qrPayload));
      setRequestIdInput(ethers.hexlify(ethers.randomBytes(32)));
      setNotice("Signed offline authorization saved to IndexedDB. Show QR to receiver.");
      await loadLocalAndChainState();
    } catch (err) {
      setError(getFriendlyWalletError(err));
    }
  };

  const syncPendingVouchers = useCallback(async () => {
    if (!isOnline || !window.ethereum || !offlineContractAddr) return;
    const pending = vouchers.filter(
      (v) => v.status === "ACCEPTED_OFFLINE" || v.status === "PENDING_SYNC"
    );
    if (pending.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);

      for (const item of pending) {
        const alreadyRedeemed = (await contract.isNonceRedeemed(
          item.auth.payer,
          BigInt(item.auth.nonce)
        )) as boolean;
        if (alreadyRedeemed) {
          await updateVoucher({
            ...item,
            status: "REJECTED",
            failureReason: "Nonce already redeemed on-chain (duplicate prevented)",
          });
          continue;
        }

        await updateVoucher({ ...item, status: "SUBMITTED" });
        const typedAuth = {
          payer: item.auth.payer,
          payee: item.auth.payee,
          amount: BigInt(item.auth.amountWei),
          nonce: BigInt(item.auth.nonce),
          requestId: item.auth.requestId,
          issuedAt: BigInt(item.auth.issuedAt),
          expiresAt: BigInt(item.auth.expiresAt),
          chainId: BigInt(item.auth.chainId),
          verifyingContract: item.auth.verifyingContract,
        };

        try {
          const tx = await contract.settlePayment(typedAuth, item.signature);
          const receipt = await tx.wait();
          if (receipt?.status === 1) {
            await updateVoucher({
              ...item,
              status: "CONFIRMED",
              txHash: tx.hash,
            });
            await recordTransaction({
              txHash: tx.hash,
              paymentMode: "OFFLINE_SETTLEMENT",
              sender: item.auth.payer,
              recipient: item.auth.payee,
              amountWei: item.auth.amountWei,
              status: "CONFIRMED",
              chainId: item.auth.chainId,
              blockNumber: receipt.blockNumber,
              gasUsed: receipt.gasUsed?.toString(),
              confirmedAt: Math.floor(Date.now() / 1000),
            }).catch(() => undefined);
          } else {
            await updateVoucher({
              ...item,
              status: "FAILED",
              txHash: tx.hash,
              failureReason: "On-chain transaction reverted",
            });
          }
        } catch (settleErr) {
          await updateVoucher({
            ...item,
            status: "REJECTED",
            failureReason: getFriendlyWalletError(settleErr),
          });
        }
      }

      setNotice("Synchronization run completed. See updated voucher statuses below.");
      await Promise.all([loadLocalAndChainState(), refreshBalance()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  }, [isOnline, offlineContractAddr, vouchers, loadLocalAndChainState, refreshBalance]);

  const handleRelayViaBackend = async () => {
    if (!isOnline) return;
    const pending = vouchers.filter(
      (v) => v.status === "ACCEPTED_OFFLINE" || v.status === "PENDING_SYNC"
    );
    if (pending.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const warnings: string[] = [];
      for (const item of pending) {
        const res = await submitOfflineToRelayer({
          auth: item.auth,
          signature: item.signature,
          immediateRelay: false,
        });
        if (res.conflictWarning) warnings.push(res.conflictWarning);
        await updateVoucher({ ...item, status: "PENDING_SYNC" });
      }
      const syncRes = await triggerBackendOfflineSync();
      setNotice(
        `Backend sync queue processed ${syncRes.summary.processed} item(s): ${syncRes.summary.confirmed} confirmed, ${syncRes.summary.retrying} retrying, ${syncRes.summary.rejected} rejected.${
          warnings.length > 0 ? ` Warning: ${warnings[0]}` : ""
        }`
      );
      await loadLocalAndChainState();
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawSettled = async () => {
    if (!window.ethereum || !offlineContractAddr) return;
    setBusy(true);
    setError(null);
    try {
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const contract = new Contract(offlineContractAddr, OFFLINE_PAYMENT_ABI, signer);
      const tx = await contract.withdraw();
      await tx.wait();
      setNotice("Withdrew settled offline payments to your wallet.");
      await Promise.all([loadLocalAndChainState(), refreshBalance()]);
    } catch (err) {
      setError(getFriendlyWalletError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Offline QR Payments</h1>
          <p className="text-sm text-slate-500 mt-1">
            Pre-funded collateral, scoped offline session signing, EIP-712 QR vouchers, and
            delayed blockchain settlement.
          </p>
        </div>

        <span
          className={`px-3 py-1 rounded-full text-xs font-medium ${
            isOnline
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-amber-50 text-amber-800 border border-amber-200"
          }`}
        >
          {isOnline ? "Online — Live Chain Sync Available" : "Offline — IndexedDB & QR Mode"}
        </span>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
        <span>
          <strong>Research Security Note:</strong> On-chain collateral and nonces prevent{" "}
          <em>double settlement</em>, but without TEE hardware or recipient-locked channels, an
          offline receiver cannot detect if a dishonest payer signed a conflicting voucher to
          another merchant until settlement. Never treat <code>ACCEPTED_OFFLINE</code> as
          confirmed.
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Panel 1: Collateral & Session Signer */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-indigo-600" />
            1. Offline Collateral &amp; Scoped Session Signer
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">
                Available Collateral{" "}
                <span className="text-[10px] font-semibold">
                  ({liveCollateralEth !== null ? "Live" : "Cached"})
                </span>
              </p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {Number(liveCollateralEth ?? cachedInfo?.collateralEth ?? "0").toFixed(4)} ETH
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Settled Payee Balance</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {Number(liveWithdrawableEth).toFixed(4)} ETH
              </p>
            </div>
          </div>

          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Deposit Collateral (ETH)
              </label>
              <input
                type="number"
                step="0.01"
                value={depositEth}
                onChange={(e) => setDepositEth(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={!isOnline || !isConnected || busy}
              onClick={() => void handleDepositCollateral()}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
            >
              Deposit
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Max/Tx (ETH)</label>
              <input
                type="number"
                step="0.01"
                value={maxPerTxEth}
                onChange={(e) => setMaxPerTxEth(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Max Cumulative
              </label>
              <input
                type="number"
                step="0.05"
                value={maxCumulativeEth}
                onChange={(e) => setMaxCumulativeEth(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={!isOnline || !isConnected || busy}
              onClick={() => void handleConfigureLimits()}
              className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Save Limits
            </button>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Offline Session Signer (No Main Key Export)
            </p>
            {sessionRecord ? (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-2">
                <p className="text-emerald-900">
                  Active Session Key:{" "}
                  <span className="font-mono">{formatAddress(sessionRecord.sessionAddress)}</span>{" "}
                  (Cap: {ethers.formatEther(sessionRecord.spendingCapWei)} ETH)
                </p>
                <button
                  type="button"
                  disabled={!isOnline || busy}
                  onClick={() => void handleRevokeSessionSigner()}
                  className="px-3 py-1 rounded bg-rose-600 text-white text-xs font-medium disabled:opacity-50"
                >
                  Revoke Session Key
                </button>
              </div>
            ) : (
              <div className="flex gap-2 items-end">
                <div className="flex-1">
                  <label className="block text-xs text-slate-600 mb-1">
                    Session Spending Cap (ETH, 24h)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={sessionCapEth}
                    onChange={(e) => setSessionCapEth(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  disabled={!isOnline || !isConnected || busy}
                  onClick={() => void handleAuthorizeSessionSigner()}
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-50"
                >
                  Authorize Offline Key
                </button>
              </div>
            )}
          </div>

          {Number(liveWithdrawableEth) > 0 && (
            <button
              type="button"
              disabled={!isOnline || busy}
              onClick={() => void handleWithdrawSettled()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Withdraw Settled Offline Funds ({Number(liveWithdrawableEth).toFixed(4)} ETH)
            </button>
          )}
        </div>

        {/* Panel 2: Sign Offline Payment */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <WifiOff className="h-4 w-4 text-indigo-600" />
            2. Create Signed Offline Authorization QR
          </h2>

          <QrScanner label="Scan Receiver's Request QR" onScan={handleLoadRequestQr} />

          <form onSubmit={(e) => void handleSignOfflinePayment(e)} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payee Address
              </label>
              <input
                type="text"
                value={payeeInput}
                onChange={(e) => setPayeeInput(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (ETH)
                </label>
                <input
                  type="number"
                  step="0.001"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Signing Mechanism
                </label>
                <select
                  value={signingMode}
                  onChange={(e) =>
                    setSigningMode(e.target.value as "SESSION_SIGNER" | "METAMASK")
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  <option value="SESSION_SIGNER">Offline Session Key (Offline-Safe)</option>
                  <option value="METAMASK">MetaMask EIP-712</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
            >
              Sign Authorization &amp; Generate QR
            </button>
          </form>

          {generatedVoucherQr && (
            <QrCodeView
              value={generatedVoucherQr}
              title="Signed Offline Payment QR"
              subtitle="Have the receiver scan this QR on their Receive / QR page."
            />
          )}
        </div>
      </div>

      {/* Panel 3: IndexedDB Vouchers & Sync */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            3. Offline Vouchers &amp; Synchronization Queue (IndexedDB)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isOnline || busy}
              onClick={() => void handleRelayViaBackend()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
            >
              Queue &amp; Relay via Backend
            </button>
            <button
              type="button"
              disabled={!isOnline || busy}
              onClick={() => void syncPendingVouchers()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Settle via MetaMask
            </button>
          </div>
        </div>

        {vouchers.length === 0 ? (
          <p className="text-sm text-slate-500">No offline authorizations stored in IndexedDB yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Payer</th>
                  <th className="py-2 pr-3">Payee</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vouchers.map((v) => (
                  <tr key={v.id}>
                    <td className="py-2.5 pr-3 font-medium">{v.role}</td>
                    <td className="py-2.5 pr-3 font-mono">{formatAddress(v.auth.payer)}</td>
                    <td className="py-2.5 pr-3 font-mono">{formatAddress(v.auth.payee)}</td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {ethers.formatEther(v.auth.amountWei)} ETH
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          v.status === "CONFIRMED"
                            ? "bg-emerald-100 text-emerald-800"
                            : v.status === "FAILED" || v.status === "REJECTED" || v.status === "EXPIRED"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-slate-500">
                      {v.txHash
                        ? `Tx: ${formatAddress(v.txHash)}`
                        : v.failureReason || `Signed via ${v.signedBy}`}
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
