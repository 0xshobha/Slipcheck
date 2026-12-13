import QRCode from "qrcode";
import { date, explorer, mintFor, type Network, type Receipt, verdict } from "./check";

export function qr(signature: string, network?: Network) {
  return QRCode.toDataURL(explorer(signature, network), {
    scale: 10,
    margin: 4,
    errorCorrectionLevel: "M",
    color: { dark: "#151632" },
  });
}
export function lines(r: Receipt, sample: boolean) {
  return [
    ["Record", sample ? "Public example" : "Payment comparison"],
    ["Result", verdict(r)],
    ["Expected", `${r.amount} ${r.token}`],
    ["Credited", `${r.received} ${r.token}`],
    ["Invoice reference (entered locally)", r.invoice || "None"],
    ["Earliest date (UTC)", r.since || "None"],
    ["Recipient wallet", r.recipient],
    ["Asset", r.token === "SOL" ? "Native SOL" : mintFor(r.network)],
    ["Signature", r.signature],
    ["Block time", date(r.time)],
    ["Finalized slot", String(r.slot)],
    ["Readers", r.sources?.join(" + ") || "Unavailable"],
    ["Checked at", date(r.checkedAt)],
    ["Explorer", explorer(r.signature, r.network)],
    [
      "Sending wallet",
      r.senders.length === 1 ? (r.senders[0] ?? "") : `${r.senders.length} wallets (see transaction)`,
    ],
    ["Expected sender", r.sender || "Not specified"],
    ["Fee payer", r.feePayer],
    ["Solana Pay reference", r.reference || "None"],
  ] as const;
}
export const disclaimer = "Unsigned comparison. Verify payer identity and invoice intent separately.";
export function download(r: Receipt, sample: boolean, blob?: Blob) {
  const content = [
    r.network === "devnet"
      ? "Slipcheck / SOLANA DEVNET / TEST FUNDS ONLY - NO MONETARY VALUE"
      : "Slipcheck / Solana mainnet",
    ...lines(r, sample).map(([key, value]) => `${key}: ${value}`),
    disclaimer,
  ].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob ?? new Blob([content], { type: "text/plain;charset=utf-8" }));
  link.download = `slipcheck-${r.network ?? "mainnet"}-${sample ? "example-" : ""}${r.signature.slice(0, 12)}.${blob ? "pdf" : "txt"}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
