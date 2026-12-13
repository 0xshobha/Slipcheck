import type { IncomingMessage, ServerResponse } from "node:http";
import { type Network, validKey } from "../src/check.js";
import { hasReference } from "./reference.js";
import { crossCheck } from "./solscan.js";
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
async function connect(url: string, network: Network, transport: typeof fetch) {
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
  return rpc;
}
export async function discover(
  reference: string,
  network: Network,
  sources = network === "devnet" ? devnet : providers,
  transport = fetch,
) {
  if (!validKey(reference, 32)) throw new LookupError(400, "Invalid payment reference.");
  const results = await Promise.allSettled(
    sources.map(async ({ url }) => {
      const rpc = await connect(url, network, transport);
      const rows = await rpc("getSignaturesForAddress", [
        reference,
        { commitment: "finalized", limit: 13 },
      ]);
      if (
        !Array.isArray(rows) ||
        rows.some(
          (row) =>
            typeof row?.signature !== "string" || !validKey(row.signature, 64) || row.err === undefined,
        )
      )
        throw Error("Invalid signature history");
      return rows;
    }),
  );
  const signatures = new Set<string>();
  let readable = false,
    overflow = false;
  for (const result of results) {
    if (result.status === "rejected") {
      if (result.reason instanceof InvalidChain)
        throw new LookupError(503, "Wrong network. Monitoring paused.");
      continue;
    }
    readable = true;
    if (result.value.length > 12) overflow = true;
    for (const row of result.value) if (row.err === null) signatures.add(row.signature);
  }
  if (!readable) throw new LookupError(503, "Cannot read payment history. Retrying shortly.");
  return { signatures: [...signatures].slice(0, 12), overflow: overflow || signatures.size > 12 };
}
async function readFrom(
  { name, url }: Provider,
  signature: string,
  network: Network,
  transport: typeof fetch,
  reference?: string,
) {
  const rpc = await connect(url, network, transport);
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
  if (reference) {
    const raw = await rpc("getTransaction", [
      signature,
      { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 },
    ]);
    if (!raw) throw Error("Unconfirmed reference");
    if (!(await hasReference(tx, raw, reference, network)))
      throw new LookupError(
        422,
        "This transfer does not carry the invoice reference in the required position.",
      );
    return { network, name, tx, reference };
  }
  return { network, name, tx };
}
export async function readNetwork(
  signature: string,
  network: Network = "mainnet",
  sources = network === "devnet" ? devnet : providers,
  transport = fetch,
  reference?: string,
) {
  if (!validKey(signature, 64)) throw new LookupError(400, "Enter a valid public signature.");
  const results = await Promise.allSettled(
    sources.map((source) => readFrom(source, signature, network, transport, reference)),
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
export function allow(ip: string) {
  const now = Date.now();
  for (const [k, v] of windows) if (v.expires <= now) windows.delete(k);
  const value = windows.get(ip) ?? { count: 0, expires: now + 60000 };
  windows.set(ip, value);
  return ++value.count <= 24;
}
async function lookup(network: Network, ip: string, body: AsyncIterable<Uint8Array>) {
  if (!allow(ip)) throw new LookupError(429, "Too many requests. Try again in a minute.");
  let text = "";
  for await (const chunk of body) {
    if (text.length + chunk.byteLength > 100) throw new LookupError(400, "Invalid signature.");
    text += Buffer.from(chunk).toString("latin1");
  }
  const signature = /^"([1-9A-HJ-NP-Za-km-z]{64,88})"$/.exec(text)?.[1];
  if (!signature) throw new LookupError(400, "Invalid signature.");
  return evidence(signature, network);
}

export async function evidence(signature: string, network: Network, reference?: string) {
  const records = await readNetwork(signature, network, undefined, fetch, reference);
  const key = process.env.SOLSCAN_API_KEY?.trim();
  const first = records[0];
  if (network !== "mainnet" || !key || !first) return records;
  const solscan = await crossCheck(signature, first.tx, key);
  if (solscan === "conflict")
    throw new LookupError(409, "Solscan and Solana disagree. Review the transaction before accepting.");
  return [{ ...first, solscan }, ...records.slice(1)];
}

async function respond(
  network: Network,
  ip: string,
  method: string | undefined,
  type: string | undefined,
  body: AsyncIterable<Uint8Array> | null,
) {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (method !== "POST" || type?.split(";")[0]?.trim() !== "application/json" || !body)
      throw new LookupError(400, "Invalid request.");
    return Response.json(await lookup(network, ip, body), { headers });
  } catch (e) {
    const err = e instanceof LookupError ? e : new LookupError(503, "Lookup interrupted. Please retry.");
    return Response.json({ error: err.message }, { status: err.status, headers });
  }
}

export function webReader(network: Network) {
  return {
    fetch(req: Request) {
      const ip = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      return respond(network, ip, req.method, req.headers.get("content-type") ?? undefined, req.body);
    },
  };
}

export async function reader(req: IncomingMessage, res: ServerResponse) {
  if (req.url !== "/api/lookup" && req.url !== "/api/devnet") {
    res
      .writeHead(404, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: "Unknown request." }));
    return;
  }
  const response = await respond(
    req.url === "/api/devnet" ? "devnet" : "mainnet",
    req.socket.remoteAddress ?? "local",
    req.method,
    req.headers["content-type"],
    req,
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}
