import type { IncomingMessage, ServerResponse } from "node:http";
import { invoiceApi } from "./invoices.js";
export async function apiNode(req: IncomingMessage, res: ServerResponse) {
  const method = req.method || "GET";
  const ledger = req.url === "/api/ledger";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > (ledger ? 165000 : req.url === "/api/mcp" ? 16384 : 1024)) {
      res.writeHead(413).end();
      return;
    }
    chunks.push(chunk);
  }
  const host = req.headers.host ?? "";
  const origin = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    ? `http://${host}`
    : `http://127.0.0.1:${req.socket.localPort}`;
  const request = new Request(`${origin}${req.url}`, {
    method,
    headers: {
      ...(ledger && req.headers.authorization ? { authorization: req.headers.authorization } : {}),
      accept: req.headers.accept || "*/*",
      ...(req.headers.origin ? { origin: req.headers.origin } : {}),
      ...(req.headers["mcp-protocol-version"]
        ? { "mcp-protocol-version": String(req.headers["mcp-protocol-version"]) }
        : {}),
      "content-type": req.headers["content-type"] || "",
      ...(req.headers["idempotency-key"]
        ? { "idempotency-key": String(req.headers["idempotency-key"]) }
        : {}),
    },
    body: method === "POST" ? Buffer.concat(chunks) : undefined,
  });
  const handle = ledger
    ? (await import("./ledger.js")).ledgerApi
    : req.url === "/api/mcp"
      ? (await import("./mcp.js")).mcp
      : invoiceApi;
  const response = await handle(request, req.socket.remoteAddress || "local");
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
