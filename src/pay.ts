import bs58 from "bs58";
import { z } from "zod";
import { display, mintFor, type Receipt, units, validate, validKey } from "./check.js";

export const termsSchema = z.strictObject({
  network: z.enum(["mainnet", "devnet"]),
  token: z.enum(["SOL", "USDC"]),
  recipient: z.string().max(44),
  amount: z.string().max(30),
  sender: z.string().max(44).optional(),
});
export type Terms = z.infer<typeof termsSchema>;
export type RequestInfo = Terms & { id: string; reference: string; paymentUri: string; qrPath: string };
export type PayStatus = {
  state: "pending" | "review" | "paid";
  request: RequestInfo;
  reason?: string;
  signatures: string[];
  receipt?: Receipt;
  settlementId?: string;
};

export function normalize(input: unknown): Terms {
  const result = termsSchema.safeParse(input);
  if (!result.success)
    throw Error("Provide network, token, recipient, a decimal amount string and optionally sender.");
  const i = result.data;
  const issue = validate({ ...i, invoice: "", signature: "" }, false);
  const n = units(i.amount, i.token);
  if (issue || !n) throw Error(issue || "Invalid amount.");
  if (i.sender === i.recipient) throw Error("Sender and recipient must be different wallets.");
  // Some Solana Pay wallets parse through a JS number. Avoid a rounded payment request.
  const amount = display(n, i.token);
  if (units(Number(amount).toFixed(i.token === "USDC" ? 6 : 9), i.token) !== n)
    throw Error("Amount exceeds wallet precision.");
  return { ...i, amount, sender: i.sender || undefined };
}
export async function hash(text: string) {
  return bs58.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  );
}
export function newKey() {
  return bs58.encode(crypto.getRandomValues(new Uint8Array(32)));
}
export async function createRequest(input: unknown, nonce = newKey()): Promise<RequestInfo> {
  const i = normalize(input);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(nonce) || bs58.decode(nonce).length !== 32)
    throw Error("Invalid invoice nonce.");
  const id = ["v1", i.network, i.token, i.amount, i.recipient, i.sender || "", nonce].join("_");
  const reference = await hash(`slipcheck/pay/${id}`);
  const params = new URLSearchParams({ amount: i.amount });
  if (i.token === "USDC") params.set("spl-token", mintFor(i.network));
  params.set("reference", reference);
  params.set("label", i.network === "devnet" ? "Slipcheck Devnet" : "Slipcheck");
  return {
    ...i,
    id,
    reference,
    paymentUri: `solana:${i.recipient}?${params}`,
    qrPath: `/api/invoices?format=qr&id=${id}`,
  };
}
export async function decodeRequest(id: string) {
  if (id.length > 210 || !id.startsWith("v1_")) throw Error("Invalid invoice ID.");
  const [, network, token, amount, recipient, sender, nonce] = id.split("_");
  if (!nonce) throw Error("Incomplete invoice ID.");
  const request = await createRequest({ network, token, amount, recipient, sender }, nonce);
  if (request.id !== id) throw Error("Invalid invoice ID.");
  return request;
}

export function matchesBill(request: RequestInfo, receipt: Receipt) {
  return Boolean(
    receipt.matched &&
      receipt.signature &&
      receipt.reference === request.reference &&
      receipt.recipient === request.recipient &&
      receipt.amount === request.amount &&
      receipt.received === request.amount &&
      receipt.network === request.network &&
      receipt.token === request.token &&
      (receipt.sender || "") === (request.sender || "") &&
      (!request.sender || (receipt.senders?.length === 1 && receipt.senders[0] === request.sender)),
  );
}

export function verifiedPayment(request: RequestInfo, result: PayStatus) {
  const receipt = result.receipt;
  if (
    result.state !== "paid" ||
    result.request?.id !== request.id ||
    result.request.reference !== request.reference ||
    !receipt ||
    !matchesBill(request, receipt) ||
    !validKey(receipt.signature, 64) ||
    result.signatures?.length !== 1 ||
    result.signatures[0] !== receipt.signature ||
    result.settlementId !== `${request.network}:${receipt.signature}`
  )
    throw Error("Inconsistent receipt. Check the transfer manually.");
  return receipt;
}
