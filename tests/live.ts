import assert from "node:assert/strict";
import { readNetwork } from "../server/reader";
import { display, reconcile, units } from "../src/check";
import { examples } from "../src/examples";

for (const input of examples) {
  const records = await readNetwork(input.signature, input.network);
  const receipt = reconcile(input, records);
  assert.equal(receipt.matched, true);
  const amount = display(BigInt(units(input.amount, input.token) ?? 0n) + 1n, input.token);
  assert.equal(reconcile({ ...input, amount }, records).issue, "under");
  console.log(
    input.network,
    input.token,
    receipt.received,
    "finalized at",
    receipt.slot,
    "via",
    receipt.sources,
    "+1 unit caught",
  );
}
