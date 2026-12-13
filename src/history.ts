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
