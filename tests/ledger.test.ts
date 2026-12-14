import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import bs58 from "bs58";
import { indexedDB } from "fake-indexeddb";
import { ledgerApi, openLedger } from "../server/ledger";
import type { Receipt } from "../src/check";
import { examples } from "../src/examples";
import { bills, historyStore } from "../src/history";
import { AllocationConflict, ledgerClient, ledgerKey } from "../src/ledger";
import { createRequest, newKey } from "../src/pay";

const origin = "http://127.0.0.1:4173";
const code = () => `slip_${newKey()}`;
const [sample, second] = examples;
assert.ok(sample && second);
const item = {
  network: "mainnet" as const,
  signature: sample.signature,
  invoiceId: "private-invoice-42",
};
const other = { ...item, signature: second.signature, invoiceId: "different" };
const adapter =
  (db: ReturnType<typeof openLedger>): typeof fetch =>
  async (path, init) => {
    const req = new Request(new URL(String(path), origin), init);
    return db.handle(req, await req.json());
  };

test("only one simultaneous allocation is new and the same decision survives a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slipcheck-tests-")),
    file = join(dir, "ledger.sqlite");
  const key = code();
  const db = openLedger(file),
    another = openLedger(file);
  try {
    const a = ledgerClient(key, adapter(db)),
      b = ledgerClient(key, adapter(another));
    await a.link("create", []);
    await b.link("join", []);
    assert.equal(await b.seen(item), false);
    const results = await Promise.all(Array.from({ length: 8 }, (_, n) => (n % 2 ? a : b).record(item)));
    assert.equal(results.filter((r) => r === "recorded").length, 1);
    assert.equal(results.filter((r) => r === "already_recorded").length, 7);
    await assert.rejects(a.record({ ...other, invoiceId: item.invoiceId }), /already allocated/);
    await assert.rejects(b.record({ ...item, invoiceId: other.invoiceId }), /already allocated/);
    assert.equal(await a.seen(other), false);
  } finally {
    db.close();
    another.close();
  }
  const restored = openLedger(file);
  try {
    const fresh = ledgerClient(key, adapter(restored));
    assert.equal(await fresh.seen(item), true);
    assert.equal(await fresh.record(item), "already_recorded");
    const bytes = readFileSync(file);
    for (const value of [key, item.invoiceId, item.signature])
      assert.equal(bytes.includes(value), false);
  } finally {
    restored.close();
    rmSync(dir, { recursive: true });
  }
});

test("linking merges fingerprints atomically and isolates independent merchants and networks", async () => {
  const db = openLedger(":memory:");
  try {
    const a = ledgerClient(code(), adapter(db)),
      b = ledgerClient(code(), adapter(db));
    await assert.rejects(b.link("join", []), /not found/);
    await a.link("create", [item]);
    await b.link("create", []);
    assert.equal(await b.seen(item), false);
    assert.equal(await a.seen({ ...item, network: "devnet" }), false);
    await assert.rejects(
      a.link("join", [other, { ...item, invoiceId: "elsewhere" }]),
      /already allocated/,
    );
    assert.equal(await a.seen(other), false);
    await a.link("join", [item, other]);
    assert.equal(await a.seen(other), true);
    await assert.rejects(a.link("join", Array(1001).fill(item)), /1,000/);
  } finally {
    db.close();
  }
});

test("the ledger rejects invalid requests and clients stop on outage or uncertain results", async () => {
  const db = openLedger(":memory:");
  try {
    assert.equal(db.handle(new Request(origin), {}).status, 401);
    const req = new Request(origin, { headers: { authorization: `Bearer ${"a".repeat(64)}` } });
    assert.equal(db.handle(req, { action: "record", ...item }).status, 400);
    assert.equal(
      (await ledgerApi(new Request(origin, { headers: { origin: "https://other.invalid" } }), "test"))
        .status,
      403,
    );
    assert.throws(() => ledgerClient(sample.recipient), /pairing code/);
    await assert.rejects(
      ledgerClient(code(), async () => {
        throw Error();
      }).record(item),
      /unavailable/,
    );
    await assert.rejects(ledgerClient(code(), async () => Response.json({})).seen(item), /Inconsistent/);
    await assert.rejects(
      ledgerClient(code(), async () => new Response(null, { status: 429 })).record(item),
      /minute/,
    );
  } finally {
    db.close();
  }
});

test("a linked browser refuses duplicate manual saves and allows its own recorded invoice to reopen", async (t) => {
  const db = openLedger(":memory:"),
    key = code();
  const client = ledgerClient(key, adapter(db));
  await client.link("create", [item]);
  globalThis.indexedDB = indexedDB;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => (k === ledgerKey ? key : null) },
  });
  t.mock.method(globalThis, "fetch", adapter(db));
  try {
    const bill = {
      ...(await createRequest({
        network: "mainnet",
        recipient: sample.recipient,
        token: "USDC",
        amount: "0.19",
      })),
      created: Date.now(),
      invoice: "Work",
    };
    const receipt: Receipt = {
      ...bill,
      received: bill.amount,
      matched: true,
      signature: item.signature,
      feePayer: sample.recipient,
      senders: [],
      time: 10,
      slot: 12,
    };
    await assert.rejects(historyStore(receipt), AllocationConflict);
    await client.record({ network: "mainnet", signature: other.signature });
    await assert.rejects(historyStore({ ...receipt, signature: other.signature }), AllocationConflict);
    assert.equal((await historyStore()).length, 0);
    await bills(bill);
    const paid = { ...receipt, signature: bs58.encode(new Uint8Array(64).fill(7)) };
    const [saved] = await bills(bill, paid);
    assert.ok(saved?.claim);
    await bills(saved, paid);
    assert.equal((await historyStore()).length, 1);
    assert.equal(await client.seen({ network: "mainnet", signature: paid.signature }), true);
  } finally {
    db.close();
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("agent reads the original invoice and only records a single consistent paid result", async () => {
  const db = openLedger(":memory:");
  const request = await createRequest({
    network: "mainnet",
    recipient: sample.recipient,
    amount: "0.19",
    token: "USDC",
  });
  const receipt = { ...request, signature: item.signature, received: "0.19", matched: true };
  const valid = {
    state: "paid",
    request,
    receipt,
    signatures: [item.signature],
    settlementId: `mainnet:${item.signature}`,
  };
  let result: unknown;
  const client = ledgerClient(code(), async (url, opts) => {
    if (url === "/api/ledger") return adapter(db)(url, opts);
    assert.equal(url, `/api/invoices?id=${request.id}`);
    return Response.json(result);
  });
  try {
    await client.link("create", []);
    for (const state of ["pending", "review"]) {
      result = { request, state };
      assert.equal(await client.recordInvoice(request.id), state);
    }
    for (const patch of [
      { request: { ...request, id: "other" } },
      { signatures: [item.signature, other.signature] },
      { settlementId: "wrong" },
      { receipt: { ...receipt, received: "0.18" } },
    ]) {
      result = { ...valid, ...patch };
      await assert.rejects(client.recordInvoice(request.id));
    }
    assert.equal(await client.seen(item), false);
    result = valid;
    assert.equal(await client.recordInvoice(request.id), "recorded");
    assert.equal(await client.recordInvoice(request.id), "already_recorded");
  } finally {
    db.close();
  }
});
