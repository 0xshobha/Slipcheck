import bs58 from "bs58";
import { type Network, validKey } from "./check";

import { decodeRequest, type PayStatus, verifiedPayment } from "./pay";
export class AllocationConflict extends Error {}
export const ledgerKey = "slipcheck:ledger:v1";
export type Allocation = { network: Network; signature: string; invoiceId?: string };
export function linkedCode() {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(ledgerKey);
}
export function ledgerClient(code: string, transport: typeof fetch = fetch) {
  const raw = code.slice(5);
  if (!code.startsWith("slip_") || !validKey(raw, 32))
    throw Error("Enter a valid Slipcheck pairing code.");
  const key = crypto.subtle.importKey(
    "raw",
    new Uint8Array(bs58.decode(raw)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  async function digest(value: string) {
    const bytes = await crypto.subtle.sign(
      "HMAC",
      await key,
      new TextEncoder().encode(`slipcheck:v1:${value}`),
    );
    return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
  }
  async function pair({ network, signature, invoiceId }: Allocation) {
    if (!validKey(signature, 64) || !["mainnet", "devnet"].includes(network))
      throw Error("Invalid payment identity.");
    const payment = await digest(`payment:${network}:${signature}`);
    const order = await digest(
      invoiceId ? `invoice:${network}:${invoiceId}` : `manual:${network}:${signature}`,
    );
    return { payment, order };
  }
  async function run(body: object) {
    const response = await transport("/api/ledger", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await digest("access")}` },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (response?.status === 429) throw Error("Ledger busy. Retry in a minute.");
    const data = await response?.json().catch(() => null);
    if (response?.status === 404 && data?.state === "unknown")
      throw Error("Ledger not found. Check the code and server.");
    if (response?.status === 409 && data?.state === "conflict")
      throw new AllocationConflict("Payment or invoice already allocated. Review the linked records.");
    if (!response?.ok)
      throw Error("Shared duplicate check unavailable. Reconnect before recording payments.");
    return data?.state;
  }
  async function record(item: Allocation): Promise<"recorded" | "already_recorded"> {
    const state = await run({ action: "record", ...(await pair(item)) });
    if (state !== "recorded" && state !== "already_recorded")
      throw Error("Payment allocation unconfirmed.");
    return state;
  }
  return {
    async link(action: "create" | "join", items: Allocation[]) {
      if (items.length > 1000) throw Error("Linking supports up to 1,000 saved payments.");
      const existing = await Promise.all(items.map(pair));
      if ((await run({ action, existing })) !== "linked")
        throw Error("Could not confirm the ledger connection.");
    },
    async seen(item: Allocation) {
      const state = await run({ action: "check", payment: (await pair(item)).payment });
      if (state !== "seen" && state !== "unseen") throw Error("Inconsistent duplicate check.");
      return state === "seen";
    },
    async recordInvoice(id: string) {
      const request = await decodeRequest(id);
      const res = await transport(`/api/invoices?id=${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(25000),
        cache: "no-store",
        redirect: "error",
      });
      if (!res.ok) throw Error("Invoice status unavailable. Retry before recording.");
      const status: PayStatus = await res.json();
      if (status.request?.id !== id || status.request.reference !== request.reference)
        throw Error("Unexpected invoice.");
      if (status.state === "pending" || status.state === "review") return status.state;
      const receipt = verifiedPayment(request, status);
      return record({ network: request.network, signature: receipt.signature, invoiceId: id });
    },
    record,
  };
}

export async function recordLinked(item: Allocation, alreadyLocal = false) {
  const code = linkedCode();
  if (code === null) return;
  const state = await ledgerClient(code).record(item);
  if (code !== linkedCode()) throw Error("Ledger changed. Review the payment before continuing.");
  if (state === "already_recorded" && !alreadyLocal)
    throw new AllocationConflict(
      "Already recorded in the shared ledger. Do not count this payment twice.",
    );
}
