import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy } from "lucide-react";

interface QrCodeViewProps {
  value: string;
  title?: string;
  subtitle?: string;
}

export const QrCodeView: React.FC<QrCodeViewProps> = ({ value, title, subtitle }) => {
  const [dataUrl, setDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!value) {
      setDataUrl("");
      return;
    }
    QRCode.toDataURL(value, { width: 260, margin: 2 })
      .then(setDataUrl)
      .catch(() => setDataUrl(""));
  }, [value]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!dataUrl) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col items-center text-center space-y-3">
      {title && <p className="text-sm font-semibold text-slate-900">{title}</p>}
      <img
        src={dataUrl}
        alt={title || "QR Code"}
        className="w-56 h-56 rounded-lg border border-slate-200 bg-white p-2"
      />
      {subtitle && <p className="text-xs text-slate-500 max-w-xs">{subtitle}</p>}
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied Payload" : "Copy QR Payload"}
      </button>
    </div>
  );
};
