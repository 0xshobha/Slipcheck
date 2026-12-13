import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { termsSchema } from "../src/pay.js";
import { invoiceApi } from "./invoices.js";
import { allow } from "./reader.js";

export async function mcp(
  req: Request,
  ip = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown",
) {
  const endpoint = new URL(req.url).origin;
  const site = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(endpoint)
    ? endpoint
    : "https://slipcheck-five.vercel.app";
  const origin = req.headers.get("origin");
  if (origin && origin !== site) return new Response(null, { status: 403 });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!allow(`mcp:${ip}`)) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  if (!req.headers.get("content-type")?.startsWith("application/json") || !req.body)
    return new Response(null, { status: 415 });
  const reader = req.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 16384) return new Response(null, { status: 413 });
    chunks.push(value);
  }
  const server = new McpServer({ name: "slipcheck", version: "1.0.0" });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  async function call(query: string, data?: unknown, key?: string) {
    const response = await invoiceApi(
      new Request(`${site}/api/invoices${query}`, {
        method: data ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      }),
      ip,
    );
    const result = await response.json();
    if (result.checkoutPath) {
      result.checkoutUrl = site + result.checkoutPath;
      result.qrUrl = site + result.request.qrPath;
    }
    if (!response.ok) result.httpStatus = response.status;
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: result,
      isError: !response.ok,
    };
  }
  const annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  };
  server.registerTool(
    "create_invoice",
    {
      description:
        "Generate a public Solana Pay link and QR URL. Use a fresh random requestKey per invoice and reuse it only for retries with identical terms. No signing. Devnet supports USDC only.",
      inputSchema: termsSchema.extend({ requestKey: z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/) }),
      annotations: { ...annotations, openWorldHint: false },
    },
    async ({ requestKey, ...terms }) => call("", terms, requestKey),
  );
  server.registerTool(
    "invoice_status",
    {
      description:
        "Check a saved invoice ID against finalized on-chain transfers. Poll pending at most every 10 seconds. Stop on review or errors. Deduplicate paid by both invoice ID and settlementId before fulfillment.",
      inputSchema: z.strictObject({ id: z.string().max(210) }),
      annotations,
    },
    async ({ id }) => call(`?id=${encodeURIComponent(id)}`),
  );
  server.registerTool(
    "verify_payment",
    {
      description:
        "Compare a supplied signature with payment terms. A match cannot settle a Solana Pay invoice. Use invoice_status for reference verification.",
      inputSchema: termsSchema.extend({ signature: z.string().max(88) }),
      annotations,
    },
    async (args) => call("?action=verify", args),
  );
  try {
    await server.connect(transport);
    return await transport.handleRequest(
      new Request(req.url, { method: "POST", headers: req.headers, body: Buffer.concat(chunks) }),
    );
  } finally {
    await server.close();
  }
}
