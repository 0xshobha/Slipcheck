import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { allow } from "./reader";

// Private, single-host service. Only opaque client fingerprints reach SQLite.
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const pair = z.strictObject({ payment: digest, order: digest });
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), existing: z.array(pair).max(1000) }),
  z.strictObject({ action: z.literal("join"), existing: z.array(pair).max(1000) }),
  z.strictObject({ action: z.literal("check"), payment: digest }),
  pair.extend({ action: z.literal("record") }),
]);

export function openLedger(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS ledgers (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE IF NOT EXISTS allocations (
      ledger TEXT NOT NULL REFERENCES ledgers(id),
      payment TEXT NOT NULL,
      invoice TEXT NOT NULL,
      PRIMARY KEY (ledger, payment),
      UNIQUE (ledger, invoice)
    );
  `);
  const exists = db.prepare("SELECT 1 FROM ledgers WHERE id=?");
  const create = db.prepare("INSERT INTO ledgers(id) VALUES(?)");
  const check = db.prepare("SELECT invoice FROM allocations WHERE ledger=? AND payment=?");
  const add = db.prepare("INSERT INTO allocations VALUES(?,?,?) ON CONFLICT DO NOTHING");
  function record(id: string, item: z.infer<typeof pair>) {
    if (add.run(id, item.payment, item.order).changes === 1) return "recorded";
    return check.get(id, item.payment)?.invoice === item.order ? "already_recorded" : "conflict";
  }
  function execute(id: string, op: z.infer<typeof input>) {
    if (op.action === "create") {
      if (exists.get(id)) return "exists";
      create.run(id);
    } else if (!exists.get(id)) return "unknown";
    if (op.action === "check") return check.get(id, op.payment) ? "seen" : "unseen";
    if (op.action === "record") return record(id, op);
    for (const item of op.existing) {
      if (record(id, item) === "conflict") return "conflict";
    }
    return "linked";
  }
  return {
    close: () => db.close(),
    handle(req: Request, body: unknown) {
      const headers = { "Cache-Control": "no-store" };
      const reply = (state: string, status: number) => Response.json({ state }, { status, headers });
      const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!token) return reply("unauthorized", 401);
      const parsed = input.safeParse(body);
      if (!parsed.success) return reply("invalid", 400);
      const id = createHash("sha256").update(token).digest("hex");
      db.exec("BEGIN IMMEDIATE");
      try {
        const state = execute(id, parsed.data);
        const status =
          state === "unknown" ? 404 : state === "exists" || state === "conflict" ? 409 : 200;
        db.exec(status === 200 ? "COMMIT" : "ROLLBACK");
        return reply(state, status);
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

let ledger: ReturnType<typeof openLedger> | undefined;
export async function ledgerApi(req: Request, ip: string) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return new Response(null, { status: 403 });
  if (req.method !== "POST" || !req.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 400 });
  if (!allow(`ledger:${ip}`))
    return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  const body = await req.json().catch(() => null);
  try {
    if (!ledger) {
      const dir = process.env.SLIPCHECK_LEDGER_DIR || join(homedir(), ".local", "share", "slipcheck");
      mkdirSync(dir, { mode: 0o700, recursive: true });
      ledger = openLedger(join(dir, "payments.sqlite"));
    }
    return ledger.handle(req, body);
  } catch {
    return Response.json({ state: "unavailable" }, { status: 503 });
  }
}
