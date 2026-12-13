import type { Receipt } from "./check";
import type { RequestInfo } from "./pay";

function openDb() {
  const db = indexedDB.open("slipcheck", 2);
  db.onupgradeneeded = () => {
    if (!db.result.objectStoreNames.contains("receipts"))
      db.result.createObjectStore("receipts", { keyPath: "signature" });
    const invoices = db.result.createObjectStore("invoices", { keyPath: "id" });
    invoices.createIndex("uniqueName", "uniqueName", { unique: true });
    invoices.createIndex("claim", "claim", { unique: true });
    invoices.createIndex("reference", "reference", { unique: true });
  };
  return db;
}

export function historyStore(receipt?: Receipt) {
  if (receipt?.network === "devnet")
    return Promise.reject(Error("Test receipts cannot be saved as payments."));
  if (receipt && !receipt.matched) return Promise.reject(Error("Only matching receipts can be saved."));
  return new Promise<Receipt[]>((resolve, reject) => {
    const db = openDb();
    db.onerror = () => reject(Error("Local storage unavailable."));
    db.onsuccess = () => {
      const tx = db.result.transaction("receipts", receipt ? "readwrite" : "readonly");
      const store = tx.objectStore("receipts");
      if (receipt) store.add(receipt);
      const all = store.getAll();
      tx.oncomplete = () => {
        db.result.close();
        resolve(all.result.sort((a, b) => b.slot - a.slot));
      };
      tx.onabort = () => {
        db.result.close();
        reject(
          Error(
            tx.error?.name === "ConstraintError"
              ? "Signature already saved."
              : "Unable to save on this device.",
          ),
        );
      };
    };
  });
}

// Portable duplicate hints only. Importing a fingerprint never creates a payment.
export const snapshotKey = "slipcheck:v1:import";
export async function fingerprint(signature: string) {
  const bytes = new TextEncoder().encode(`slipcheck:mainnet:${signature}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}
export function parseSnapshot(text: string): string[] {
  if (text.length > 750000) throw Error("File too large.");
  const data = JSON.parse(text);
  if (
    data?.format !== "slipcheck-mainnet-v1" ||
    !Array.isArray(data.hashes) ||
    data.hashes.length > 10000 ||
    !data.hashes.every((n: unknown) => typeof n === "string" && /^[a-f0-9]{64}$/.test(n))
  )
    throw Error("Invalid file.");
  return [...new Set<string>(data.hashes)];
}
export async function snapshot(receipts: Pick<Receipt, "signature" | "network">[], imported: string[]) {
  const local = receipts.filter((i) => i.network !== "devnet").map((i) => fingerprint(i.signature));
  const hashes = [...new Set([...imported, ...(await Promise.all(local))])];
  if (hashes.length > 10000) throw Error("Too many signatures.");
  return JSON.stringify({ format: "slipcheck-mainnet-v1", hashes });
}

export type Bill = RequestInfo & { invoice: string; created: number; claim?: string };
export function matchesBill(request: RequestInfo, receipt: Receipt) {
  return Boolean(
    receipt.matched &&
      receipt.signature &&
      receipt.reference === request.reference &&
      receipt.recipient === request.recipient &&
      receipt.amount === request.amount &&
      receipt.received === request.amount &&
      receipt.network === request.network &&
      receipt.token === request.token &&
      (receipt.sender || "") === (request.sender || "") &&
      (!request.sender || (receipt.senders?.length === 1 && receipt.senders[0] === request.sender)),
  );
}
export async function bills(add?: Bill, receipt?: Receipt) {
  if (receipt) {
    if (!add || !matchesBill(add, receipt)) throw Error("Receipt does not match the invoice.");
    if (add.network === "mainnet") {
      const stored = localStorage.getItem(snapshotKey);
      if (stored && parseSnapshot(stored).includes(await fingerprint(receipt.signature)))
        throw Error("This signature appears in imported history. Check for a duplicate.");
    }
  }
  return new Promise<Bill[]>((resolve, reject) => {
    const db = openDb();
    db.onerror = db.onblocked = () =>
      reject(Error("Invoice storage unavailable. Close older tabs and try again."));
    db.onsuccess = () => {
      const tx = db.result.transaction(["invoices", "receipts"], add ? "readwrite" : "readonly");
      const store = tx.objectStore("invoices");
      let rows: Bill[] = [];
      const list = () => {
        const all = store.getAll();
        all.onsuccess = () => {
          rows = all.result;
        };
      };
      if (add && receipt) {
        const get = store.get(add.id);
        get.onsuccess = () => {
          const current: Bill | undefined = get.result;
          const claim = `${add.network}:${receipt.signature}`;
          if (
            !current ||
            current.reference !== add.reference ||
            (current.claim && current.claim !== claim)
          ) {
            tx.abort();
            return;
          }
          // Serial read/write transaction across both stores also covers a manual save in another tab.
          if (!current.claim) {
            if (add.network === "mainnet")
              tx.objectStore("receipts").add({
                ...receipt,
                invoice: current.invoice,
                invoiceId: current.id,
              });
            store.put({ ...current, claim });
          }
          list();
        };
      } else {
        if (add) store.add({ ...add, uniqueName: `${add.network}:${add.invoice.trim().toLowerCase()}` });
        list();
      }
      tx.oncomplete = () => {
        db.result.close();
        resolve(rows.sort((a, b) => b.created - a.created));
      };
      tx.onabort = () => {
        db.result.close();
        reject(
          Error(
            tx.error?.name === "ConstraintError"
              ? receipt
                ? "Already recorded. A payment can only be allocated once."
                : "Invoice already exists. Open the saved invoice or choose a different name."
              : "Could not record this invoice. Review your saved payments.",
          ),
        );
      };
    };
  });
}

// Export the local allocation record separately from the live chain verdict.
export function invoiceCsv(rows: Bill[], network: RequestInfo["network"]) {
  const cell = (value: string) => {
    const text = /^\s*[=+@-]/u.test(value) ? `'${value}` : value;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return [
    [
      "Network",
      "Invoice name",
      "Created UTC",
      "Amount",
      "Token",
      "Recipient",
      "Expected sender",
      "Reference",
      "Invoice ID",
      "Recorded signature",
    ],
    ...rows
      .filter((row) => row.network === network)
      .map((row) => [
        network,
        row.invoice,
        new Date(row.created).toISOString(),
        row.amount,
        row.token,
        row.recipient,
        row.sender ?? "",
        row.reference,
        row.id,
        row.claim?.split(":")[1] ?? "",
      ]),
  ]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");
}
