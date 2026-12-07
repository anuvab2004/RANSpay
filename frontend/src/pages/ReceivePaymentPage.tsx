import React, { useState } from "react";
import { ethers } from "ethers";
import { AlertCircle, CheckCircle2, QrCode, ShieldCheck } from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import { QrCodeView } from "../components/QrCodeView";
import { QrScanner } from "../components/QrScanner";
import {
  buildVoucherId,
  saveVoucherUnique,
  type OfflineVoucherRecord,
} from "../offline/db";
import {
  verifyAuthorizationLocally,
  type PaymentRequestQr,
  type SignedVoucherQr,
} from "../offline/eip712";

export const ReceivePaymentPage: React.FC = () => {
  const { isConnected, address, chainId } = useWallet();
  const [amountEth, setAmountEth] = useState("0.05");
  const [requestPayload, setRequestPayload] = useState<string>("");
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const handleGenerateRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!address || !chainId) return;
    const parsed = Number(amountEth);
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    const req: PaymentRequestQr = {
      type: "P2P_PAYMENT_REQUEST",
      requestId: ethers.hexlify(ethers.randomBytes(32)),
      payee: address,
      amountEth,
      chainId,
      createdAt: Math.floor(Date.now() / 1000),
    };
    setRequestPayload(JSON.stringify(req));
  };

  const handleScanSignedVoucher = async (rawText: string) => {
    setScanError(null);
    setScanResult(null);
    try {
      const parsed = JSON.parse(rawText) as SignedVoucherQr;
      if (parsed.type !== "P2P_SIGNED_VOUCHER" || !parsed.auth || !parsed.signature) {
        setScanError("Scanned QR is not a valid signed offline payment voucher.");
        return;
      }

      if (address && ethers.getAddress(parsed.auth.payee) !== ethers.getAddress(address)) {
        setScanError("This offline payment is addressed to a different recipient.");
        return;
      }

      const verification = verifyAuthorizationLocally(parsed.auth, parsed.signature);
      if (!verification.valid) {
        setScanError(verification.reason || "Local signature verification failed.");
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      const record: OfflineVoucherRecord = {
        id: buildVoucherId(parsed.auth.chainId, parsed.auth.payer, parsed.auth.nonce),
        role: "RECEIVER",
        status: "ACCEPTED_OFFLINE",
        auth: parsed.auth,
        signature: parsed.signature,
        signedBy: parsed.signedBy,
        signerAddress: verification.recoveredSigner || parsed.signerAddress,
        createdAt: now,
        updatedAt: now,
      };

      await saveVoucherUnique(record);
      setScanResult(
        `Accepted provisionally (${ethers.formatEther(parsed.auth.amountWei)} ETH from ${parsed.auth.payer}). Stored in IndexedDB for settlement once online.`
      );
    } catch (err) {
      setScanError(err instanceof Error ? err.message : "Failed to process signed QR.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Receive Payment &amp; QR</h1>
        <p className="text-sm text-slate-500 mt-1">
          Generate payment request QR codes and accept signed offline payment authorizations into
          local IndexedDB storage.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <QrCode className="h-4 w-4 text-indigo-600" />
            1. Generate Payment Request QR
          </h2>

          {!isConnected || !address ? (
            <p className="text-sm text-slate-500">Connect your wallet to generate a request QR.</p>
          ) : (
            <>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                <span className="text-slate-500">Your Wallet Address:</span>
                <p className="font-mono text-slate-900 mt-1 break-all">{address}</p>
              </div>

              <form onSubmit={handleGenerateRequest} className="flex gap-2 items-end">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Requested Amount (ETH)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.0001"
                    value={amountEth}
                    onChange={(e) => setAmountEth(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
                >
                  Generate QR
                </button>
              </form>

              {requestPayload && (
                <QrCodeView
                  value={requestPayload}
                  title="Payment Request QR"
                  subtitle="Have the sender scan this QR code on their Offline Pay page."
                />
              )}
            </>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            2. Scan &amp; Verify Signed Offline Payment
          </h2>
          <p className="text-xs text-slate-500">
            Verifies the EIP-712 signature and expiration locally without internet. Accepted
            payments remain <strong>Provisional (ACCEPTED_OFFLINE)</strong> until settled on-chain.
          </p>

          <QrScanner
            label="Scan Sender's Signed Payment QR"
            onScan={(txt) => void handleScanSignedVoucher(txt)}
          />

          {scanError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          )}

          {scanResult && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-amber-700" />
              <span>{scanResult}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
