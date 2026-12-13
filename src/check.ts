import bs58 from "bs58";
import { z } from "zod";

export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const DEV_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export type Network = "mainnet" | "devnet";
export const mintFor = (network: Network = "mainnet") => (network === "devnet" ? DEV_USDC : USDC);
export const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SYSTEM = "11111111111111111111111111111111";
export const decimals = { USDC: 6, SOL: 9 };
export type Token = keyof typeof decimals;
export type Invoice = {
  signature: string;
  recipient: string;
  token: Token;
  amount: string;
  invoice: string;
  reference?: string;
  since?: string;
  sender?: string;
  network?: Network;
};

export function validKey(value: string, size: number) {
  const bytes = value.length <= 88 && bs58.decodeUnsafe(value);
  return !!bytes && bytes.length === size && bytes.some((n) => n !== 0);
}
export function units(value: string, token: Token) {
  const d = decimals[token];
  if (!/^\d{1,20}(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > d) return null;
  const n = BigInt(whole + fraction.padEnd(d, "0"));
  return n > 0n && n < 2n ** 64n ? n : null;
}
export function display(n: bigint, token: Token) {
  const d = decimals[token];
  const value = n.toString().padStart(d + 1, "0");
  const f = value.slice(-d).replace(/0+$/, "");
  return value.slice(0, -d) + (f ? `.${f}` : "");
}
export function validate(i: Invoice, requireSignature = true) {
  if (i.network === "devnet" && i.token !== "USDC") return "Choose USDC on Devnet.";
  if (i.reference !== undefined && !validKey(i.reference, 32)) return "Invalid payment reference.";
  if (requireSignature && !validKey(i.signature, 64))
    return "Enter a Solana signature or an explorer link for the selected network.";
  if (!validKey(i.recipient, 32)) return "Enter a valid Solana wallet address.";
  if (i.sender && !validKey(i.sender, 32)) return "Enter the expected sending wallet or leave it blank.";
  if (!units(i.amount, i.token))
    return `Enter a positive ${i.token} amount with up to ${decimals[i.token]} decimals.`;
  if (
    i.since &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(i.since) ||
      !Number.isFinite(Date.parse(i.since)) ||
      new Date(i.since).toISOString().slice(0, 10) !== i.since)
  )
    return "Choose a valid invoice date.";
  if (i.invoice.length > 48 || /[\r\n\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(i.invoice))
    return "Use a single line of up to 48 characters for your invoice.";
}
const balance = z.object({
  accountIndex: z.int().nonnegative(),
  mint: z.string(),
  owner: z.string().optional(),
  programId: z.string().optional(),
  uiTokenAmount: z.object({ amount: z.string().regex(/^\d{1,20}$/), decimals: z.int() }),
});
const ix = z.object({ programId: z.string(), parsed: z.unknown().optional() });
const transaction = z.object({
  slot: z.int().positive(),
  blockTime: z.int().positive().max(8640000000000).nullable(),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({
      accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean() })),
      instructions: z.array(ix),
    }),
  }),
  meta: z.object({
    err: z.unknown(),
    preBalances: z.array(z.number()),
    postBalances: z.array(z.number()),
    preTokenBalances: z.array(balance).optional(),
    postTokenBalances: z.array(balance).optional(),
  }),
});
type Tx = z.infer<typeof transaction>;
type Balance = z.infer<typeof balance>;
const transfer = z.object({
  type: z.enum(["transfer", "transferChecked"]),
  info: z.object({
    source: z.string(),
    destination: z.string(),
    lamports: z.number().optional(),
    amount: z.string().optional(),
    mint: z.string().optional(),
    tokenAmount: z.object({ amount: z.string(), decimals: z.number() }).optional(),
  }),
});
function usdc(b: Balance, mint: string) {
  return b.mint === mint && b.programId === SPL && b.uiTokenAmount.decimals === 6;
}
function credit(tx: Tx, wallet: string, token: Token, mint: string) {
  const { preBalances, postBalances, preTokenBalances: pre, postTokenBalances: post } = tx.meta;
  const { accountKeys: keys, instructions } = tx.transaction.message;
  const index = (address: string) => keys.findIndex((k) => k.pubkey === address);
  const key = index(wallet);
  // Keep this a receipt for direct transfers. A swap signed by the recipient can also increase a balance.
  if (keys[key]?.signer) return null;
  let net = 0n;
  let incoming = 0n;
  const wallets = new Set<string>();
  if (token === "SOL") {
    if (key < 0) return 0n;
    const a = preBalances[key],
      b = postBalances[key];
    if (a === undefined || b === undefined || !Number.isSafeInteger(a) || !Number.isSafeInteger(b))
      return null;
    net = BigInt(b) - BigInt(a);
  } else {
    if (!pre || !post) return null;
    for (const rows of [pre, post]) {
      if (new Set(rows.map((b) => b.accountIndex)).size !== rows.length) return null;
    }
    // Aggregate across all token accounts so internal moves never count as new money.
    for (const [rows, sign] of [
      [pre, -1n],
      [post, 1n],
    ] as const) {
      for (const b of rows) {
        if (b.mint !== mint) continue;
        if (!usdc(b, mint) || !b.owner || !keys[b.accountIndex]) return null;
        if (b.owner === wallet) net += sign * BigInt(b.uiTokenAmount.amount);
      }
    }
  }
  for (const instruction of instructions) {
    const parsed = transfer.safeParse(instruction.parsed);
    if (!parsed.success) continue;
    const { type, info } = parsed.data;
    if (token === "SOL") {
      if (instruction.programId !== SYSTEM || type !== "transfer" || info.destination !== wallet)
        continue;
      if (
        !info.lamports ||
        !Number.isSafeInteger(info.lamports) ||
        info.lamports < 0 ||
        info.source === wallet
      )
        return null;
      if (!validKey(info.source, 32) || index(info.source) < 0) return null;
      wallets.add(info.source);
      incoming += BigInt(info.lamports);
    } else {
      if (instruction.programId !== SPL) continue;
      const dest = post?.find((b) => b.accountIndex === index(info.destination));
      if (!dest || !usdc(dest, mint) || dest.owner !== wallet) continue;
      const before = pre?.find((b) => b.accountIndex === dest.accountIndex);
      if (before && (!usdc(before, mint) || before.owner !== wallet)) return null;
      const source = pre?.find((b) => b.accountIndex === index(info.source));
      if (!source || !usdc(source, mint) || !source.owner || source.owner === wallet) return null;
      // Fee sponsorship and delegates can make the signer different from the funding wallet.
      const after = post?.find((b) => b.accountIndex === source.accountIndex);
      if (!validKey(source.owner, 32) || !after || !usdc(after, mint) || after.owner !== source.owner)
        return null;
      const checked = type === "transferChecked";
      if (checked && (info.mint !== mint || info.tokenAmount?.decimals !== 6)) return null;
      const amount = checked ? info.tokenAmount?.amount : info.amount;
      if (!amount || !/^\d{1,20}$/.test(amount)) return null;
      if (BigInt(amount) > 0n) wallets.add(source.owner);
      incoming += BigInt(amount);
    }
  }
  if (net <= 0n && !incoming) return 0n;
  return incoming === net ? { net, senders: [...wallets].sort() } : null;
}
export type Receipt = Invoice & {
  slot: number;
  time: number | null;
  received: string;
  senders: string[];
  feePayer: string;
  matched: boolean;
  invoiceId?: string;
  sources?: string[];
  solscan?: "confirmed" | "unavailable";
  checkedAt?: number;
  issue?: "sender" | "date" | "under" | "over" | "unknown-date";
};
export function check(invoice: Invoice, raw: unknown): Receipt {
  const error = validate(invoice);
  if (error) throw Error(error);
  if (raw === null)
    throw Error("No finalized transaction found. Check the signature or retry in a moment.");
  const result = transaction.safeParse(raw);
  if (!result.success || result.data.transaction.signatures[0] !== invoice.signature)
    throw Error("Could not verify the returned transaction data.");
  const tx = result.data;
  if (tx.meta.err !== null)
    throw Error("Transaction failed or its status is unavailable. No receipt issued.");
  // For a Solana Pay match, only the referenced instruction can explain the net credit.
  if (invoice.reference)
    tx.transaction.message.instructions = tx.transaction.message.instructions.slice(-1);
  const payment = credit(tx, invoice.recipient, invoice.token, mintFor(invoice.network));
  if (payment === null)
    throw Error("Unable to isolate a direct payment. Review this transaction in Solscan.");
  if (!payment)
    throw Error(
      `No direct ${invoice.token} credit found for this wallet. Check the token and recipient.`,
    );
  const { net: received, senders } = payment;
  const payer = tx.transaction.message.accountKeys[0];
  if (!payer?.signer || !validKey(payer.pubkey, 32)) throw Error("Fee payer unavailable.");
  const expected = units(invoice.amount, invoice.token);
  if (!expected) throw Error("Invalid amount.");
  const issue =
    invoice.sender && (senders.length !== 1 || senders[0] !== invoice.sender)
      ? "sender"
      : invoice.since && tx.blockTime === null
        ? "unknown-date"
        : invoice.since && tx.blockTime && tx.blockTime * 1000 < Date.parse(invoice.since)
          ? "date"
          : received < expected
            ? "under"
            : received > expected
              ? "over"
              : undefined;
  return {
    ...invoice,
    senders,
    feePayer: payer.pubkey,
    slot: tx.slot,
    time: tx.blockTime,
    received: display(received, invoice.token),
    matched: !issue,
    issue,
  };
}

export function reconcile(i: Invoice, records: unknown): Receipt {
  const evidence = z
    .array(
      z.object({
        name: z.string().min(1),
        network: z.literal(i.network ?? "mainnet"),
        tx: z.unknown(),
        reference: i.reference ? z.literal(i.reference) : z.undefined().optional(),
        solscan: z.enum(["confirmed", "unavailable"]).optional(),
      }),
    )
    .min(1)
    .max(2)
    .safeParse(records);
  if (!evidence.success) throw Error("Invalid reader response or wrong network. Recheck your transfer.");
  const [first, ...rest] = evidence.data.map(({ tx }) => check(i, tx));
  if (
    !first ||
    rest.some(
      (r) =>
        r.slot !== first.slot ||
        r.time !== first.time ||
        r.received !== first.received ||
        r.feePayer !== first.feePayer ||
        r.senders.join() !== first.senders.join(),
    )
  )
    throw Error("Network readers disagree. Check the signature on Solscan before accepting it.");
  return {
    ...first,
    solscan: evidence.data[0]?.solscan,
    sources: [...new Set(evidence.data.map((r) => r.name))],
    checkedAt: Math.floor(Date.now() / 1000),
  };
}

export function signatureOf(text: string, network: Network = "mainnet") {
  const raw = text.trim();
  if (!raw.startsWith("https://")) return raw;
  try {
    const url = new URL(raw);
    if (!["solscan.io", "explorer.solana.com"].includes(url.host) || url.username || url.password)
      return raw;
    const clusters = url.searchParams.getAll("cluster");
    if (
      clusters.length > 1 ||
      (network === "devnet"
        ? clusters[0] !== "devnet"
        : clusters.length && !["mainnet-beta", "mainnet"].includes(clusters[0] ?? ""))
    )
      return raw;
    return /^\/tx\/([1-9A-HJ-NP-Za-km-z]+)\/?$/.exec(url.pathname)?.[1] ?? raw;
  } catch {
    return raw;
  }
}
export const explorer = (sig: string, network: Network = "mainnet") =>
  `https://solscan.io/tx/${sig}${network === "devnet" ? "?cluster=devnet" : ""}`;
export const date = (seconds: number | null | undefined) =>
  seconds
    ? `${new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`
    : "Unavailable";
export function verdict(r: Receipt) {
  if (r.issue === "sender") return r.senders.length > 1 ? "Multiple senders" : "Sender mismatch";
  if (r.issue === "date") return "Predates invoice";
  if (r.issue === "unknown-date") return "Date unavailable";
  if (r.matched) return r.sender ? "Sender and amount matched" : "Amount matched";
  const a = units(r.amount, r.token),
    b = units(r.received, r.token);
  if (!a || !b) return "Amount mismatch";
  return `${display(a > b ? a - b : b - a, r.token)} ${r.token} ${a > b ? "short" : "over"}`;
}
