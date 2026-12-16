import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { examples } from "../src/examples";
import { newKey } from "../src/pay";

const base = process.env.SLIPCHECK_URL || "http://127.0.0.1:4173";
const client = new Client({ name: "slipcheck-live", version: "1.0.0" });
const requestKey = newKey();
const dev = examples.find((i) => i.network === "devnet");
assert.ok(dev);
async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError && r.structuredContent, JSON.stringify(r.content).slice(0, 220));
  return r.structuredContent as Record<string, unknown>;
}
try {
  const docs = await fetch(new URL("/llms.txt", base));
  assert.equal(docs.status, 200, "Missing public agent instructions");
  assert.match(docs.headers.get("content-type") ?? "", /^text\/plain/i);
  const instructions = await docs.text();
  for (const path of ["/api/invoices", "/api/mcp"]) assert.ok(instructions.includes(path));
  await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", base)));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.deepEqual(names, ["create_invoice", "invoice_status", "verify_payment"]);
  for (const name of names) assert.ok(instructions.includes(name));
  console.log("Agent instructions match both public endpoints and all three MCP tools.");
  const fields = {
    amount: dev.amount,
    token: dev.token,
    network: dev.network,
    recipient: dev.recipient,
  };
  const issued = await call("create_invoice", { ...fields, requestKey });
  const res = await fetch(new URL("/api/invoices", base), {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": requestKey },
    body: JSON.stringify(fields),
  });
  assert.equal(res.status, 201);
  const invoice = await res.json();
  assert.deepEqual(issued.request, invoice.request);
  assert.equal(issued.checkoutUrl, new URL(invoice.checkoutPath, base).href);
  const qr = await fetch(new URL(invoice.request.qrPath, base));
  assert.equal(qr.headers.get("content-type"), "image/png");
  assert.ok((await qr.arrayBuffer()).byteLength > 500);
  const lookup = await fetch(new URL(invoice.statusPath, base));
  assert.equal(lookup.status, 200);
  const status = await call("invoice_status", { id: invoice.request.id });
  assert.deepEqual(await lookup.json(), status);
  assert.equal(status.state, "pending");
  assert.equal(status.retryAfterSeconds, 10);
  console.log("Devnet invoice created, REST and MCP agree, PNG returned, fresh reference pending.");
  for (const i of [dev, ...examples.filter((i) => i.network === "mainnet")]) {
    const args = {
      amount: i.amount,
      token: i.token,
      network: i.network,
      recipient: i.recipient,
      signature: i.signature,
    };
    const verified = await call("verify_payment", args);
    assert.equal(verified.state, "matched");
    console.log(i.network, i.token, "reference-free comparison matched");
  }
} finally {
  await client.close();
}
