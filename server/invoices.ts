import QRCode from "qrcode";
import { explorer, reconcile, validKey, verdict } from "../src/check.js";
import {
  createRequest,
  decodeRequest,
  hash,
  normalize,
  type PayStatus,
  type RequestInfo,
} from "../src/pay.js";
import { allow, discover, evidence, LookupError } from "./reader.js";

export async function inspect(
  request: RequestInfo,
  find = discover,
  read = evidence,
): Promise<PayStatus> {
  const { reference, network, recipient, amount, sender, token } = request;
  const { signatures, overflow } = await find(reference, network);
  const review = (reason: string): PayStatus => ({ state: "review", request, signatures, reason });
  if (overflow || signatures.length > 1)
    return review("Multiple transfers mention this reference. Review them before accepting a payment.");
  const signature = signatures[0];
  if (!signature) return { state: "pending", request, signatures };
  let records: unknown;
  try {
    records = await read(signature, network, reference);
  } catch (error) {
    if (error instanceof LookupError && [409, 422].includes(error.status)) return review(error.message);
    throw error;
  }
  try {
    const receipt = reconcile(
      { network, recipient, amount, sender, token, reference, signature, invoice: "" },
      records,
    );
    if (!receipt.matched) return review(verdict(receipt));
    return { state: "paid", request, signatures, receipt, settlementId: `${network}:${signature}` };
  } catch (e) {
    return review(e instanceof Error ? e.message : "Check the transaction manually.");
  }
}
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
async function body(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json" || !req.body)
    throw Error("Use application/json.");
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length > 1024 || text.length + value.length > 1024) throw Error("Request too large.");
    text += decoder.decode(value);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Error("Invalid JSON.");
  }
}
export async function invoiceApi(
  req: Request,
  ip = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown",
) {
  if (!allow(`pay:${ip}`))
    return json({ error: "Rate limited. Retry in a minute.", retryAfterSeconds: 60 }, 429);
  const q = new URL(req.url).searchParams;
  try {
    if (req.method === "POST") {
      const input = await body(req);
      if (q.size === 1 && q.get("action") === "verify") {
        const { signature, ...terms } = input ?? {};
        const i = normalize(terms);
        if (typeof signature !== "string" || !validKey(signature, 64))
          return json({ error: "Invalid signature." }, 400);
        const records = await evidence(signature, i.network);
        try {
          const receipt = reconcile({ ...i, signature, invoice: "" }, records);
          return json({
            state: receipt.matched ? "matched" : "mismatch",
            receipt,
            explorer: explorer(signature, i.network),
          });
        } catch {
          return json({
            state: "review",
            reason: "No verifiable direct credit or conflicting records.",
          });
        }
      }
      if (q.size) return json({ error: "Unknown action." }, 400);
      const key = req.headers.get("Idempotency-Key");
      if (key !== null && !/^[a-zA-Z0-9_-]{16,100}$/.test(key))
        return json({ error: "Use a unique 16–100 character Idempotency-Key." }, 400);
      const request = await createRequest(input, key ? await hash(`slipcheck/nonce/${key}`) : undefined);
      return json(
        { request, statusPath: `/api/invoices?id=${request.id}`, checkoutPath: `/#pay=${request.id}` },
        201,
      );
    }
    if (req.method !== "GET") return json({ error: "Use POST or GET." }, 405);
    if (q.getAll("id").length !== 1 || q.size !== (q.get("format") === "qr" ? 2 : 1))
      return json({ error: "Provide one invoice ID." }, 400);
    const request = await decodeRequest(q.get("id") ?? "");
    if (q.get("format") === "qr") {
      const image = await QRCode.toBuffer(request.paymentUri, {
        width: 600,
        margin: 4,
        errorCorrectionLevel: "M",
      });
      return new Response(new Uint8Array(image), {
        headers: { ...headers, "Content-Type": "image/png" },
      });
    }
    const result = await inspect(request);
    return json({ ...result, ...(result.state === "pending" ? { retryAfterSeconds: 10 } : {}) });
  } catch (e) {
    if (e instanceof LookupError) return json({ error: e.message }, e.status);
    return json({ error: e instanceof Error ? e.message : "Invalid payment request." }, 400);
  }
}
