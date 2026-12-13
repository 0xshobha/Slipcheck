import type { IncomingMessage, ServerResponse } from "node:http";
import { type Network, validKey } from "../src/check";
export const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const GENESIS = { mainnet: MAINNET, devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" };
const devnet = [{ name: "Solana", url: "https://api.devnet.solana.com" }];
export const providers = process.env.SOLANA_RPC_URL
  ? [{ name: "Configured RPC", url: process.env.SOLANA_RPC_URL }]
  : [
      { name: "Solana", url: "https://api.mainnet-beta.solana.com" },
      { name: "PublicNode", url: "https://solana-rpc.publicnode.com" },
    ];

class InvalidChain extends Error {}
export class LookupError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export type Provider = (typeof providers)[number];
async function readFrom(
  { name, url }: Provider,
  signature: string,
  network: Network,
  transport: typeof fetch,
) {
  const signal = AbortSignal.timeout(9500);
  async function rpc(method: string, params: unknown[]) {
    const res = await transport(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal,
    });
    if (!res.ok) throw Error("Provider unavailable");
    const data = await res.json();
    if (data.jsonrpc !== "2.0" || data.id !== 1 || data.error || data.result === undefined)
      throw Error("RPC error");
    return data.result;
  }
  if ((await rpc("getGenesisHash", [])) !== GENESIS[network]) throw new InvalidChain();
  const [tx, statuses] = await Promise.all([
    rpc("getTransaction", [
      signature,
      { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 1 },
    ]),
    rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]),
  ]);
  const status = statuses?.value?.[0];
  if (status === null && tx === null) return null;
  if (status?.err != null || tx?.meta?.err != null)
    throw new LookupError(422, "Transaction failed on Solana. No receipt issued.");
  if (status?.confirmationStatus !== "finalized" || !tx)
    throw new LookupError(409, "Finality is unconfirmed. Wait a moment and check again.");
  if (
    tx.transaction?.signatures?.[0] !== signature ||
    !Number.isSafeInteger(tx.slot) ||
    tx.slot !== status.slot ||
    tx.meta?.err !== null ||
    status.err !== null
  )
    throw new LookupError(409, "The transaction and its status disagree. Review it on Solscan.");
  return { network, name, tx };
}
export async function readNetwork(
  signature: string,
  network: Network = "mainnet",
  sources = network === "devnet" ? devnet : providers,
  transport = fetch,
) {
  if (!validKey(signature, 64)) throw new LookupError(400, "Enter a valid public signature.");
  const results = await Promise.allSettled(
    sources.map((source) => readFrom(source, signature, network, transport)),
  );
  const records = [];
  for (const r of results) {
    if (r.status === "fulfilled") {
      if (r.value) records.push(r.value);
      continue;
    }
    if (r.reason instanceof InvalidChain)
      throw new LookupError(
        503,
        "The reader is connected to a different network. Verification stopped.",
      );
    if (r.reason instanceof LookupError) throw r.reason;
  }
  if (!records.length) {
    if (results.some((r) => r.status === "fulfilled"))
      throw new LookupError(
        404,
        "No finalized record found. Check the signature or retry after finalization.",
      );
    throw new LookupError(503, "Solana readers are unavailable or busy. Retry in a moment.");
  }
  return records;
}
const windows = new Map<string, { count: number; expires: number }>();
function allow(ip: string) {
  const now = Date.now();
  for (const [k, v] of windows) if (v.expires <= now) windows.delete(k);
  const value = windows.get(ip) ?? { count: 0, expires: now + 60000 };
  windows.set(ip, value);
  return ++value.count <= 24;
}
export async function reader(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  function send(status: number, data: unknown) {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  }
  if (req.url !== "/api/lookup" && req.url !== "/api/devnet")
    return send(404, { error: "Unknown request." });
  if (req.method !== "POST" || req.headers["content-type"] !== "application/json")
    return send(400, { error: "Invalid request." });
  if (!allow(req.socket.remoteAddress ?? "local"))
    return send(429, { error: "Too many requests. Try again in a minute." });
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 100) return send(400, { error: "Invalid signature." });
    }
    const signature = /^"([1-9A-HJ-NP-Za-km-z]{64,88})"$/.exec(body)?.[1];
    if (!signature) return send(400, { error: "Invalid signature." });
    send(200, await readNetwork(signature, req.url === "/api/devnet" ? "devnet" : "mainnet"));
  } catch (err) {
    if (err instanceof LookupError) return send(err.status, { error: err.message });
    send(503, { error: "Lookup interrupted. Please retry." });
  }
}
