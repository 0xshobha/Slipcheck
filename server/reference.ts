import { address, getProgramDerivedAddress } from "@solana/addresses";
import bs58 from "bs58";
import { z } from "zod";
import { mintFor, type Network, SPL, SYSTEM, validKey } from "../src/check.js";

const wire = z.object({
  slot: z.int(),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({
      accountKeys: z.array(z.string()),
      instructions: z.array(z.object({ programIdIndex: z.int(), accounts: z.array(z.int()) })),
    }),
  }),
  meta: z.object({
    err: z.null(),
    loadedAddresses: z
      .object({ writable: z.array(z.string()), readonly: z.array(z.string()) })
      .optional(),
  }),
});
const parsed = z.object({
  slot: z.int(),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({
      accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean(), writable: z.boolean() })),
      instructions: z.array(z.object({ programId: z.string(), parsed: z.unknown().optional() })),
    }),
  }),
  meta: z.object({
    postTokenBalances: z
      .array(z.object({ accountIndex: z.int(), owner: z.string().optional(), mint: z.string() }))
      .optional(),
  }),
});
const transfer = z.object({
  type: z.enum(["transfer", "transferChecked"]),
  info: z.object({ source: z.string(), destination: z.string(), mint: z.string().optional() }),
});

// jsonParsed omits the remaining account indexes. Bind the reference to the
// final transfer itself by checking the compiled instruction from the same slot.
export async function hasReference(tx: unknown, raw: unknown, reference: string, network: Network) {
  const a = parsed.safeParse(tx),
    b = wire.safeParse(raw);
  if (!a.success || !b.success || !validKey(reference, 32)) return false;
  const { message, signatures } = a.data.transaction;
  const { message: compiled } = b.data.transaction;
  const loaded = b.data.meta.loadedAddresses;
  const keys = [...compiled.accountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
  const ix = message.instructions.at(-1),
    last = compiled.instructions.at(-1);
  if (
    !ix ||
    !last ||
    a.data.slot !== b.data.slot ||
    !signatures.length ||
    signatures.join() !== b.data.transaction.signatures.join() ||
    compiled.instructions.length !== message.instructions.length ||
    keys.length !== message.accountKeys.length ||
    keys.some((k, i) => k !== message.accountKeys[i]?.pubkey) ||
    keys[last.programIdIndex] !== ix.programId
  )
    return false;
  const fields = transfer.safeParse(ix.parsed);
  if (!fields.success) return false;
  const { type, info } = fields.data;
  const accounts = last.accounts.map((i) => keys[i]);
  const ref = message.accountKeys.find((k) => k.pubkey === reference);
  if (
    !ref ||
    ref.writable ||
    ref.signer ||
    accounts.includes(undefined) ||
    accounts.at(-1) !== reference ||
    new Set(accounts).size !== accounts.length ||
    accounts[0] !== info.source
  )
    return false;
  if (ix.programId === SYSTEM)
    return (
      network === "mainnet" &&
      type === "transfer" &&
      accounts.length === 3 &&
      accounts[1] === info.destination
    );
  const checked = type === "transferChecked";
  const mint = mintFor(network);
  if (
    ix.programId !== SPL ||
    accounts.length !== (checked ? 5 : 4) ||
    accounts[checked ? 2 : 1] !== info.destination ||
    (checked && (accounts[1] !== mint || info.mint !== mint))
  )
    return false;
  const dest = a.data.meta.postTokenBalances?.find((row) => keys[row.accountIndex] === info.destination);
  if (!dest?.owner || dest.mint !== mint || !validKey(dest.owner, 32)) return false;
  const [ata] = await getProgramDerivedAddress({
    programAddress: address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    seeds: [dest.owner, SPL, mint].map((k) => bs58.decode(k)),
  });
  return ata === info.destination;
}
