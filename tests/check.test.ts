import assert from "node:assert/strict";
import test from "node:test";
import bs58 from "bs58";
import { check, display, type Invoice, SPL, SYSTEM, USDC, units, validate } from "../src/check";

const key = (n: number, size = 32) => bs58.encode(new Uint8Array(size).fill(n));
const input: Invoice = {
  signature: key(6, 64),
  recipient: key(1),
  amount: "2.000001",
  token: "USDC",
  invoice: "invoice-101",
};
function balance(accountIndex: number, owner: string, amount: string) {
  return { accountIndex, owner, programId: SPL, mint: USDC, uiTokenAmount: { amount, decimals: 6 } };
}
function fixture() {
  return {
    slot: 123,
    blockTime: 1700000000,
    transaction: {
      signatures: [input.signature],
      message: {
        accountKeys: [key(2), key(3), key(4), key(1)].map((pubkey, i) => ({ pubkey, signer: i === 0 })),
        instructions: [
          {
            programId: SPL,
            parsed: {
              type: "transferChecked",
              info: {
                source: key(3),
                destination: key(4),
                mint: USDC,
                tokenAmount: { amount: "2000001", decimals: 6 },
              },
            },
          },
        ] as unknown[],
      },
    },
    meta: {
      err: null,
      preBalances: [9999999, 0, 0, 1000],
      postBalances: [7994998, 0, 0, 2001001],
      preTokenBalances: [balance(1, key(2), "3000000"), balance(2, key(1), "500000")],
      postTokenBalances: [balance(1, key(2), "999999"), balance(2, key(1), "2500001")],
    },
  };
}
test("validates base58 byte lengths and rejects zero values", () => {
  assert.equal(validate(input), undefined);
  for (const s of ["0", key(1), key(0, 64), "abc", "1".repeat(1000)])
    assert.ok(validate({ ...input, signature: s }));
  assert.ok(validate({ ...input, recipient: input.signature }));
});
test("decimal units round trip exactly beyond JS safe integers", () => {
  for (const bad of ["", "1e3", "0", "-1", ".1", "2.0000001", "18446744073709.551616"])
    assert.equal(units(bad, "USDC"), null);
  assert.equal(units("18446744073709.551615", "USDC"), 2n ** 64n - 1n);
  assert.equal(display(1n, "SOL"), "0.000000001");
  assert.equal(display(2000000n, "USDC"), "2");
});
test("valid USDC transfer with pre-existing balance generates an exact receipt", () => {
  assert.equal(check(input, fixture()).matched, true);
});
test("new token account and unchecked legacy SPL transfer", () => {
  const t = fixture();
  t.meta.preTokenBalances.pop();
  t.meta.postTokenBalances[1] = balance(2, key(1), "2000001");
  t.transaction.message.instructions = [
    {
      programId: SPL,
      parsed: { type: "transfer", info: { source: key(3), destination: key(4), amount: "2000001" } },
    },
  ];
  assert.equal(check(input, t).matched, true);
});
test("underpayment or overpayment by one base unit never matches", () => {
  for (const amount of ["2", "2.000002"])
    assert.equal(check({ ...input, amount }, fixture()).matched, false);
});
test("missing, failed, invalid and unrelated signatures fail closed", () => {
  const t = fixture();
  for (const raw of [
    null,
    {},
    { ...t, meta: null },
    { ...t, meta: { ...t.meta, err: { code: 1 } } },
    { ...t, meta: { ...t.meta, err: undefined } },
  ])
    assert.throws(() => check(input, raw));
  assert.throws(() => check({ ...input, signature: key(9, 64) }, t));
  assert.throws(() => check({ ...input, recipient: key(7) }, t));
});
test("rejects wrong mint, token program, decimals, owner changes and self-transfers", () => {
  for (const patch of [
    { mint: key(9) },
    { programId: key(6) },
    { owner: key(5) },
    { uiTokenAmount: { amount: "2500001", decimals: 9 } },
  ]) {
    const t = fixture();
    Object.assign(t.meta.postTokenBalances[1] ?? {}, patch);
    assert.throws(() => check(input, t));
  }
  const t = fixture();
  t.meta.preTokenBalances[0] = balance(1, key(1), "3000000");
  assert.throws(() => check(input, t));
});
test("net wallet change must agree with a genuine direct instruction", () => {
  const t = fixture();
  t.meta.postTokenBalances[1] = balance(2, key(1), "2500002");
  assert.throws(() => check(input, t), /isolate/);
  const other = fixture();
  other.transaction.message.instructions = [];
  assert.throws(() => check(input, other));
});
test("native SOL exact amount, mismatched balance and unsafe numbers", () => {
  const t = fixture();
  const i: Invoice = { ...input, token: "SOL", amount: "0.002000001" };
  t.transaction.message.instructions = [
    {
      programId: SYSTEM,
      parsed: { type: "transfer", info: { source: key(2), destination: key(1), lamports: 2000001 } },
    },
  ];
  assert.equal(check(i, t).matched, true);
  for (const v of [2001000, Number.MAX_SAFE_INTEGER + 1]) {
    t.meta.postBalances[3] = v;
    assert.throws(() => check(i, t));
  }
});

test("receipt storage rejects mismatches and concurrent reuse without overwriting the invoice", async () => {
  globalThis.indexedDB = (await import("fake-indexeddb")).indexedDB;
  const { historyStore } = await import("../src/history");
  const r = check(input, fixture());
  await assert.rejects(historyStore({ ...r, matched: false }), /matching/);
  const attempts = await Promise.allSettled([
    historyStore(r),
    historyStore({ ...r, invoice: "invoice-102" }),
  ]);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  const saved = await historyStore();
  assert.equal(saved.length, 1);
  await assert.rejects(historyStore({ ...r, invoice: "another" }), /already saved/);
  assert.deepEqual(await historyStore(), saved);
});

test("invoice date compares midnight UTC, preserving exact historical credit", () => {
  const t = fixture();
  assert.equal(check({ ...input, since: "2023-11-14" }, t).matched, true);
  assert.equal(check({ ...input, since: "2023-11-15" }, t).issue, "date");
  assert.equal(
    check({ ...input, since: "2023-11-14" }, { ...t, blockTime: null }).issue,
    "unknown-date",
  );
  assert.throws(() => check({ ...input, since: "2024-02-31" }, t));
});
test("Devnet and mainnet reject the other Circle mint and cannot share receipts", async () => {
  const { DEV_USDC, explorer, signatureOf, reconcile } = await import("../src/check");
  const { historyStore } = await import("../src/history");
  const dev: Invoice = { ...input, network: "devnet" };
  assert.throws(() => check(dev, fixture()));
  const testTx = JSON.parse(JSON.stringify(fixture()).replaceAll(USDC, DEV_USDC));
  const result = check(dev, testTx);
  assert.equal(result.matched, true);
  await assert.rejects(historyStore(result), /Test receipts/);
  assert.throws(() => check(input, testTx));
  assert.throws(
    () => reconcile(dev, [{ name: "Solana", network: "mainnet", tx: testTx }]),
    /wrong network/,
  );
  const url = explorer(input.signature, "devnet");
  assert.equal(signatureOf(url, "devnet"), input.signature);
  assert.notEqual(signatureOf(url), input.signature);
  assert.notEqual(signatureOf(explorer(input.signature), "devnet"), input.signature);
  assert.equal(signatureOf(explorer(input.signature)), input.signature);
  assert.throws(() => check({ ...dev, token: "SOL" }, testTx));
});
test("two readers must agree, even on the same amount", async () => {
  const { reconcile } = await import("../src/check");
  const a = { name: "a", network: "mainnet", tx: fixture() };
  const b = { ...a, name: "b", tx: fixture() };
  assert.deepEqual(reconcile(input, [a, b]).sources, ["a", "b"]);
  b.tx.slot++;
  assert.throws(() => reconcile(input, [a, b]), /disagree/);
});
test("reader verifies genesis, finalized status, slot and signature with no invented fallback", async () => {
  const { readNetwork, MAINNET, GENESIS } = await import("../server/reader");
  const sources = [{ name: "test", url: "https://example.invalid" }];
  const tx = fixture();
  const status = { slot: tx.slot, err: null, confirmationStatus: "finalized" };
  const results: Record<string, unknown> = {
    getGenesisHash: MAINNET,
    getTransaction: tx,
    getSignatureStatuses: { value: [status] },
  };
  const transport: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    return Response.json({ jsonrpc: "2.0", id: 1, result: results[body.method] });
  };
  const read = () => readNetwork(input.signature, "mainnet", sources, transport);
  assert.equal((await read()).length, 1);
  status.slot++;
  await assert.rejects(read(), /disagree/);
  status.slot--;
  status.confirmationStatus = "confirmed";
  await assert.rejects(read(), /unconfirmed/);
  results.getGenesisHash = GENESIS.devnet;
  await assert.rejects(read(), /different network/);
  await assert.rejects(
    readNetwork(input.signature, "mainnet", sources, async () => new Response("", { status: 429 })),
    /unavailable/,
  );
});

test("Devnet export keeps the test mint and explorer cluster", async () => {
  const { lines } = await import("../src/proof");
  const { DEV_USDC } = await import("../src/check");
  const r = { ...check(input, fixture()), network: "devnet" as const };
  const fields = Object.fromEntries(lines(r, true));
  assert.equal(fields.Asset, DEV_USDC);
  assert.equal(fields.Explorer, `https://solscan.io/tx/${input.signature}?cluster=devnet`);
});

test("a fee sponsor is not the owner of the USDC source account", () => {
  const tx = fixture();
  tx.transaction.message.accountKeys[0] = { pubkey: key(8), signer: true };
  const r = check({ ...input, sender: key(2) }, tx);
  assert.equal(r.matched, true);
  assert.equal(r.feePayer, key(8));
  assert.deepEqual(r.senders, [key(2)]);
  assert.equal(check({ ...input, sender: key(8) }, tx).issue, "sender");
  assert.throws(() => check({ ...input, sender: "bad" }, tx), /sending wallet/);
  tx.meta.postTokenBalances[0] = balance(1, key(9), "999999");
  assert.throws(() => check(input, tx), /isolate/);
});
test("two contributing SOL sources cannot match a single expected sender", () => {
  const t = fixture();
  const i: Invoice = { ...input, token: "SOL", amount: "0.002000001" };
  t.transaction.message.instructions = [key(3), key(4)].map((source, j) => ({
    programId: SYSTEM,
    parsed: { type: "transfer", info: { source, destination: key(1), lamports: 1000000 + j } },
  }));
  assert.deepEqual(check(i, t).senders, [key(3), key(4)].sort());
  assert.equal(check({ ...i, sender: key(3) }, t).issue, "sender");
});
test("readers must agree on funding wallets and the fee payer", async () => {
  const { reconcile } = await import("../src/check");
  const a = { name: "a", network: "mainnet", tx: fixture() };
  const b = { ...a, name: "b", tx: fixture() };
  b.tx.transaction.message.accountKeys[0] = { pubkey: key(9), signer: true };
  assert.throws(() => reconcile(input, [a, b]), /disagree/);
  b.tx = fixture();
  b.tx.meta.preTokenBalances[0] = balance(1, key(9), "3000000");
  b.tx.meta.postTokenBalances[0] = balance(1, key(9), "999999");
  assert.throws(() => reconcile(input, [a, b]), /disagree/);
});

test("both deployed routes reject bad inputs without querying the chain", async () => {
  const { default: live } = await import("../api/lookup");
  const { default: dev } = await import("../api/devnet");
  for (const route of [live, dev]) {
    for (const opts of [
      {},
      { method: "POST", body: '"signature"' },
      { method: "POST", body: "x".repeat(110), headers: { "Content-Type": "application/json" } },
      {
        method: "POST",
        body: JSON.stringify({ signature: input.signature }),
        headers: { "Content-Type": "application/json" },
      },
    ]) {
      const response = await route.fetch(new Request("https://example.com", opts));
      assert.equal(response.status, 400);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  }
});
