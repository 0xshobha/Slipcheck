import assert from "node:assert/strict";
import test from "node:test";
import { crossCheck } from "../server/solscan";
import type { Invoice } from "../src/check";
import { examples } from "../src/examples";
import { fingerprint, parseSnapshot, snapshot } from "../src/history";
import { sharedInvoice, sharePath } from "../src/links";

const input = examples[0];
assert.ok(input);
test("shared checks and requests only contain public inputs and never a verdict", () => {
  for (const i of examples) {
    const full: Invoice & { matched: boolean } = {
      ...i,
      sender: input.recipient,
      since: "2026-12-01",
      invoice: "private",
      matched: true,
    };
    const link = sharePath(full);
    assert.ok(!link.includes("private") && !link.includes("matched"));
    const hash = link.slice(1);
    assert.deepEqual(sharedInvoice(hash), { ...i, sender: full.sender, since: full.since });
    for (const suffix of ["&network=devnet", "&matched=true", "&invoice=foo"])
      assert.equal(sharedInvoice(hash + suffix), undefined);
    const request = sharePath({ ...full, signature: "" }).slice(1);
    assert.equal(sharedInvoice(request)?.signature, "");
    assert.equal(sharedInvoice(request.replace("#request", "#check")), undefined);
    assert.equal(sharedInvoice(hash.replace("#check", "#request")), undefined);
  }
  assert.throws(() => sharePath({ ...input, amount: "-1" }));
  assert.throws(() => sharePath({ ...input, recipient: "invalid" }));
});
const tx = {
  slot: 42,
  blockTime: 100,
  meta: { fee: 5000 },
  transaction: { message: { accountKeys: [{ pubkey: "payer" }] } },
};
const sample = {
  tx_hash: input.signature,
  block_id: 42,
  block_time: 100,
  status: 1,
  fee: 5000,
  signer: ["payer"],
};
test("Solscan compares transaction metadata and sends only the signature with server authentication", async () => {
  const verify = (patch: Partial<typeof sample>) =>
    crossCheck(input.signature, tx, "fixture", async (url, init) => {
      assert.equal(
        String(url),
        `https://pro-api.solscan.io/v2.0/transaction/detail?tx=${input.signature}`,
      );
      assert.equal(new Headers(init?.headers).get("token"), "fixture");
      assert.equal(init?.redirect, "error");
      return Response.json({ success: true, data: { ...sample, ...patch } });
    });
  assert.equal(await verify({}), "confirmed");
  for (const patch of [
    { tx_hash: "other" },
    { block_id: 43 },
    { block_time: 101 },
    { status: 0 },
    { fee: 0 },
    { signer: ["other"] },
  ])
    assert.equal(await verify(patch), "conflict");
});
test("unavailable or malformed Solscan responses cannot imply agreement", async () => {
  for (const res of [
    new Response(null, { status: 401 }),
    Response.json({ success: true, data: {} }),
    new Response("invalid"),
  ])
    assert.equal(await crossCheck(input.signature, tx, "fixture", async () => res), "unavailable");
  assert.equal(
    await crossCheck(input.signature, tx, "fixture", async () => {
      throw Error();
    }),
    "unavailable",
  );
});

test("portable duplicate history contains only unique Mainnet hashes", async () => {
  const hash = await fingerprint(input.signature);
  const serialized = await snapshot(examples, [hash]);
  const hashes = parseSnapshot(serialized);
  assert.equal(hashes.length, 2);
  assert.ok(hashes.includes(hash));
  assert.ok(!serialized.includes(input.signature));
  const dev = examples[2];
  assert.ok(dev);
  assert.ok(!hashes.includes(await fingerprint(dev.signature)));
  assert.throws(() => parseSnapshot('{"format":"slipcheck-mainnet-v1","hashes":["invalid"]}'));
  assert.throws(() => parseSnapshot(JSON.stringify(examples)));
});
