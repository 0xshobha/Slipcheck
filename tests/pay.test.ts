import assert from "node:assert/strict";
import test from "node:test";
import bs58 from "bs58";
import { indexedDB } from "fake-indexeddb";
import { inspect, invoiceApi } from "../server/invoices";
import { mcp } from "../server/mcp";
import { discover, GENESIS, LookupError } from "../server/reader";
import { hasReference } from "../server/reference";
import { DEV_USDC, type Receipt, reconcile, SPL, SYSTEM, USDC } from "../src/check";
import { bills, historyStore, matchesBill } from "../src/history";
import { createRequest, decodeRequest, newKey } from "../src/pay";

const addr = (n: number, length = 32) => bs58.encode(new Uint8Array(length).fill(n));
const recipient = addr(1),
  sender = addr(2),
  signature = addr(3, 64);
const dev = { network: "devnet", token: "USDC", amount: "0.190000", recipient, sender };
const sol = { ...dev, network: "mainnet", token: "SOL" };
const api = "http://localhost/api/invoices";
const post = (obj: object) =>
  new Request(api, {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": "12345678-abcdef01" },
    body: JSON.stringify(obj),
  });
test("Solana Pay amounts, keys and mints round trip without a private invoice label", async () => {
  const request = await createRequest(dev);
  assert.deepEqual(await decodeRequest(request.id), request);
  const parsed = new URL(request.paymentUri);
  assert.equal(parsed.protocol, "solana:");
  assert.equal(parsed.pathname, recipient);
  assert.equal(parsed.searchParams.get("spl-token"), DEV_USDC);
  assert.equal(parsed.searchParams.get("amount"), "0.19");
  assert.deepEqual(parsed.searchParams.getAll("reference"), [request.reference]);
  assert.equal(bs58.decode(request.reference).length, 32);
  assert.notEqual((await createRequest(dev)).reference, request.reference);
  assert.ok(!new URL((await createRequest(sol)).paymentUri).searchParams.has("spl-token"));
  assert.equal(
    new URL((await createRequest({ ...dev, network: "mainnet" })).paymentUri).searchParams.get(
      "spl-token",
    ),
    USDC,
  );
  for (const patch of [
    { network: "other" },
    { sender: recipient },
    { amount: 1 },
    { amount: "1e8" },
    { token: "SOL" },
    { recipient: "none" },
    { invoice: "private" },
    { reference: sender },
    { amount: "0.0000001" },
  ])
    await assert.rejects(createRequest({ ...dev, ...patch }));
  await assert.rejects(decodeRequest(`${request.id}_extra`));
});
test("keyed REST retries return identical terms and QR output, changes invalidate old payment references", async () => {
  const a = await (await invoiceApi(post(dev))).json(),
    b = await (await invoiceApi(post({ ...dev, amount: "0.19" }))).json();
  assert.deepEqual(a, b);
  for (const patch of [
    { recipient: addr(6) },
    { sender: addr(7) },
    { amount: "0.20" },
    { network: "mainnet" },
  ]) {
    const c = await (await invoiceApi(post({ ...dev, ...patch }))).json();
    assert.notEqual(a.request.reference, c.request.reference);
  }
  const qr = await invoiceApi(new Request(`http://localhost${a.request.qrPath}`));
  assert.equal(qr.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await qr.arrayBuffer()).slice(0, 4)], [137, 80, 78, 71]);
  assert.equal((await invoiceApi(new Request(`${api}?id=invalid`))).status, 400);
  assert.equal((await invoiceApi(post({ ...dev, token: "SOL" }))).status, 400);
});
function pair(reference: string) {
  const keys = [sender, recipient, SYSTEM, reference];
  const tx = {
    slot: 19,
    blockTime: 1700000000,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: keys.map((pubkey, i) => ({ pubkey, signer: i === 0, writable: i < 2 })),
        instructions: [
          {
            programId: SYSTEM,
            parsed: {
              type: "transfer",
              info: { source: sender, destination: recipient, lamports: 190000000 },
            },
          },
        ],
      },
    },
    meta: { err: null, preBalances: [400000000, 100], postBalances: [209995000, 190000100] },
  };
  const raw = {
    slot: 19,
    transaction: {
      signatures: [signature],
      message: { accountKeys: keys, instructions: [{ programIdIndex: 2, accounts: [0, 1, 3] }] },
    },
    meta: { err: null },
  };
  return { tx, raw };
}
test("reference must be the unique readonly extra key of the final transfer", async () => {
  const ref = newKey();
  const { tx, raw } = pair(ref);
  assert.ok(await hasReference(tx, raw, ref, "mainnet"));
  assert.ok(!(await hasReference(tx, raw, ref, "devnet")));
  assert.ok(!(await hasReference(tx, raw, newKey(), "mainnet")));
  assert.ok(!(await hasReference(tx, { ...raw, slot: 20 }, ref, "mainnet")));
  for (const accounts of [
    [0, 1],
    [0, 1, 3, 3],
    [0, 3, 1],
    [0, 1, 2, 3],
  ]) {
    raw.transaction.message.instructions = [{ programIdIndex: 2, accounts }];
    assert.ok(!(await hasReference(tx, raw, ref, "mainnet")));
  }
  raw.transaction.message.instructions = [{ programIdIndex: 2, accounts: [0, 1, 3] }];
  for (const patch of [{ writable: true }, { signer: true }]) {
    tx.transaction.message.accountKeys[3] = { pubkey: ref, writable: false, signer: false, ...patch };
    assert.ok(!(await hasReference(tx, raw, ref, "mainnet")));
  }
});
test("Devnet USDC needs a matching associated token account and Circle mint", async () => {
  const ref = newKey();
  const owner = "FW4URpvTX53P6P4GBUJaDyoY52eN5RWnn17cdGL1zqLf";
  const destination = "8NHarzVmAkA9KFLtGpznjrAQdc8HdyN5Jd5QMFrjoha9";
  const keys = [sender, addr(5), DEV_USDC, destination, SPL, ref];
  const tx = {
    slot: 5,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: keys.map((pubkey, i) => ({
          pubkey,
          signer: i === 0,
          writable: i === 0 || i === 1 || i === 3,
        })),
        instructions: [
          {
            programId: SPL,
            parsed: { type: "transferChecked", info: { source: addr(5), destination, mint: DEV_USDC } },
          },
        ],
      },
    },
    meta: { postTokenBalances: [{ accountIndex: 3, owner, mint: DEV_USDC }] },
  };
  const raw = {
    slot: 5,
    transaction: {
      signatures: [signature],
      message: { accountKeys: keys, instructions: [{ programIdIndex: 4, accounts: [1, 2, 3, 0, 5] }] },
    },
    meta: { err: null },
  };
  assert.ok(await hasReference(tx, raw, ref, "devnet"));
  assert.ok(!(await hasReference(tx, raw, ref, "mainnet")));
  tx.meta.postTokenBalances = [{ accountIndex: 3, owner: recipient, mint: DEV_USDC }];
  assert.ok(!(await hasReference(tx, raw, ref, "devnet")));
});
test("discovery rejects unavailable readers and wrong genesis, skips failed transactions and merges RPC results", async () => {
  const sources = [
    { name: "first", url: "https://one" },
    { name: "second", url: "https://two" },
  ];
  const mock =
    (genesis: string): typeof fetch =>
    async (_, opts) => {
      const { method, params } = JSON.parse(String(opts?.body));
      if (method === "getSignaturesForAddress") assert.equal(params[1].commitment, "finalized");
      return Response.json({
        jsonrpc: "2.0",
        id: 1,
        result:
          method === "getGenesisHash"
            ? genesis
            : [
                { signature, err: null },
                { signature: addr(6, 64), err: "failed" },
              ],
      });
    };
  assert.deepEqual((await discover(sender, "devnet", sources, mock(GENESIS.devnet))).signatures, [
    signature,
  ]);
  await assert.rejects(discover(sender, "mainnet", sources, mock(GENESIS.devnet)), /Wrong network/);
  await assert.rejects(
    discover(sender, "mainnet", sources, async () => {
      throw Error();
    }),
    /Cannot read/,
  );
});
test("only one verified reference settles and duplicate transfers force manual review", async () => {
  const req = await createRequest(sol);
  const find = async () => ({ signatures: [signature], overflow: false });
  const { tx } = pair(req.reference);
  const record = { network: "mainnet" as const, name: "provider", tx, reference: req.reference };
  const read = async () => [record];
  assert.equal(
    (await inspect(req, async () => ({ signatures: [], overflow: false }), read)).state,
    "pending",
  );
  const paid = await inspect(req, find, read);
  assert.equal(paid.state, "paid");
  assert.equal(paid.settlementId, (await inspect(req, find, read)).settlementId);
  const other = await createRequest(sol);
  assert.equal((await inspect(other, find, read)).state, "review");
  assert.throws(() =>
    reconcile(
      { ...sol, network: "mainnet", token: "SOL", reference: other.reference, signature, invoice: "" },
      [record],
    ),
  );
  for (const patch of [{ recipient: addr(8) }, { sender: addr(9) }, { amount: "0.190000001" }]) {
    const next = await createRequest({ ...sol, ...patch });
    assert.equal(
      (await inspect(next, find, async () => [{ ...record, reference: next.reference }])).state,
      "review",
    );
  }
  const multi = await inspect(
    req,
    async () => ({ signatures: [signature, addr(8, 64)], overflow: false }),
    read,
  );
  assert.equal(multi.state, "review");
  assert.ok(!multi.settlementId);
  await assert.rejects(
    inspect(req, find, async () => {
      throw new LookupError(503, "unavailable");
    }),
    /unavailable/,
  );
});
test("checkout and saved invoices require the same exact funding and receipt details", async () => {
  const request = await createRequest(sol);
  const receipt = {
    ...request,
    invoice: "",
    signature,
    feePayer: sender,
    senders: [sender],
    received: request.amount,
    matched: true,
    slot: 19,
    time: 1700000000,
  };
  assert.equal(matchesBill(request, receipt), true);
  for (const patch of [
    { senders: [recipient] },
    { senders: [sender, recipient] },
    { received: "0.18" },
    { network: "devnet" as const },
    { token: "USDC" as const },
    { reference: recipient },
    { recipient: sender },
  ]) {
    assert.equal(matchesBill(request, { ...receipt, ...patch }), false);
  }
});
test("atomic ledger handles concurrent allocation, retry, duplicate names and manual receipt collision", async () => {
  globalThis.indexedDB = indexedDB;
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: () => null },
    configurable: true,
  });
  const entry = async (invoice: string) => ({
    ...(await createRequest(sol)),
    invoice,
    created: Date.now(),
  });
  const a = await entry("one"),
    b = await entry("two");
  await bills(a);
  await bills(b);
  await assert.rejects(bills(await entry("ONE")), /already exists/);
  const receipt = (bill: typeof a): Receipt => ({
    ...bill,
    signature,
    feePayer: sender,
    senders: [sender],
    received: bill.amount,
    matched: true,
    slot: 10,
    time: 120,
  });
  const attempts = await Promise.allSettled([bills(a, receipt(a)), bills(b, receipt(b))]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  const current = (await bills()).find((i) => i.claim);
  assert.ok(current);
  await bills(current, receipt(current));
  assert.equal((await historyStore()).length, 1);
  await assert.rejects(historyStore(receipt(a)), /already saved/);
  await assert.rejects(bills(current, { ...receipt(current), signature: addr(10, 64) }));
  const sim = { ...(await createRequest(dev)), created: Date.now(), invoice: "one" };
  await bills(sim);
  await bills(sim, receipt(sim));
  assert.equal((await historyStore()).length, 1);
});
test("MCP exposes only the three no-signing tools and rejects an unexpected browser origin", async () => {
  const req = (origin: string) =>
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  assert.equal((await mcp(req("https://elsewhere.invalid"))).status, 403);
  const output = await (await mcp(req("http://localhost"))).json();
  assert.deepEqual(
    output.result.tools.map((i: { name: string }) => i.name),
    ["create_invoice", "invoice_status", "verify_payment"],
  );
});
test("local CSV keeps networks separate, quotes private names and preserves exact decimal amounts", async () => {
  const { invoiceCsv } = await import("../src/history");
  const item = {
    ...(await createRequest(dev)),
    invoice: ' =SUM(1,2) "order"',
    created: 10000,
    claim: `devnet:${signature}`,
  };
  const csv = invoiceCsv([item], "devnet");
  assert.ok(csv.includes(`"' =SUM(1,2) ""order"""`));
  assert.ok(csv.includes('"0.19","USDC"'));
  assert.ok(csv.includes(signature));
  assert.equal(invoiceCsv([item], "mainnet").split("\r\n").length, 1);
});
