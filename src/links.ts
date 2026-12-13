import { type Invoice, validate } from "./check";

export function sharePath(i: Invoice) {
  const q = new URLSearchParams({
    network: i.network ?? "mainnet",
    token: i.token,
    recipient: i.recipient.trim(),
    amount: i.amount.trim(),
  });
  if (i.sender?.trim()) q.set("sender", i.sender.trim());
  if (i.since) q.set("since", i.since);
  if (i.signature) q.set("signature", i.signature);
  const path = `/#${i.signature ? "check?" : "request?"}${q}`;
  if (!sharedInvoice(path.slice(1))) throw Error("Check the payment details before sharing.");
  return path;
}

export function sharedInvoice(hash: string): Invoice | undefined {
  if (hash.length > 640) return;
  const match = /^#(request|check)\?(.+)$/.exec(hash);
  if (!match) return;
  const q = new URLSearchParams(match[2]);
  const network = q.get("network"),
    token = q.get("token");
  const check = match[1] === "check";
  const fields = ["network", "token", "recipient", "amount", "sender", "since"];
  if (check) fields.push("signature");
  for (const k of q.keys()) if (!fields.includes(k) || q.getAll(k).length !== 1) return;
  if ((network !== "mainnet" && network !== "devnet") || (token !== "SOL" && token !== "USDC")) return;
  const invoice: Invoice = {
    network,
    token,
    recipient: q.get("recipient") ?? "",
    amount: q.get("amount") ?? "",
    signature: q.get("signature") ?? "",
    sender: q.get("sender") ?? "",
    since: q.get("since") ?? "",
    invoice: "",
  };
  if (!validate(invoice, check)) return invoice;
}
