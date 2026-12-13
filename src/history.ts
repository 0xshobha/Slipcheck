import type { Receipt } from "./check";
export function historyStore(receipt?: Receipt) {
  if (receipt?.network === "devnet")
    return Promise.reject(Error("Test receipts cannot be saved as payments."));
  if (receipt && !receipt.matched) return Promise.reject(Error("Only matching receipts can be saved."));
  return new Promise<Receipt[]>((resolve, reject) => {
    const db = indexedDB.open("slipcheck", 1);
    db.onupgradeneeded = () => db.result.createObjectStore("receipts", { keyPath: "signature" });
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
