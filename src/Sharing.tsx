import { Check, Link2 } from "lucide-react";
import { useState } from "react";
import type { Invoice, Receipt } from "./check";
import { parseSnapshot, snapshot, snapshotKey } from "./history";
import { sharePath } from "./links";

export function Share({ value }: { value: Invoice }) {
  const [copied, setCopied] = useState("");
  const [fallback, manual] = useState("");
  const link = typeof window === "undefined" ? "" : window.location.origin + sharePath(value);
  const label = value.signature ? "Copy check link" : "Copy request link";
  return (
    <div className="share">
      <button
        className="quiet"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link);
            setCopied(link);
            manual("");
            setTimeout(() => setCopied(""), 2800);
          } catch {
            manual(link);
          }
        }}
      >
        {copied && copied === link ? (
          <>
            <Check />
            Link copied
          </>
        ) : (
          <>
            <Link2 />
            {label}
          </>
        )}
      </button>
      <small>
        Includes wallets, amount{value.since ? ", date" : ""}
        {value.signature ? " and signature" : ""}. Invoice reference stays private.
      </small>
      {fallback && fallback === link && (
        <input
          readOnly
          aria-label="Select link to copy"
          onFocus={(e) => e.target.select()}
          value={link}
        />
      )}
    </div>
  );
}

export function HistoryTransfer({
  receipts,
  imported,
  update,
}: {
  receipts: Receipt[];
  imported: string[];
  update: (hashes: string[]) => void;
}) {
  const [notice, tell] = useState("");
  async function download() {
    try {
      const text = await snapshot(receipts, imported);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      a.download = "slipcheck-duplicates.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch {
      tell("Could not export duplicate history.");
    }
  }
  async function load(file: File) {
    try {
      if (file.size > 750000) throw Error();
      const hashes = parseSnapshot(await file.text());
      const merged = await snapshot([], [...hashes, ...imported]);
      localStorage.setItem(snapshotKey, merged);
      update(parseSnapshot(merged));
      tell("Duplicate checks updated. Your saved receipts are unchanged.");
    } catch {
      tell("Could not import. Use a Slipcheck duplicate file with up to 10,000 entries.");
    }
  }
  return (
    <>
      <h3>Check duplicates on another device</h3>
      <p>
        Export signature hashes and import the file on your other device. Only use your own files. Repeat
        after saving new payments.
      </p>
      <div className="transfer">
        {receipts.length + imported.length > 0 && (
          <button className="outline" type="button" onClick={download}>
            Export hashes
          </button>
        )}
        <label>
          Import hashes
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void load(file);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {imported.length > 0 && (
        <button
          type="button"
          className="quiet"
          onClick={() => {
            try {
              localStorage.removeItem(snapshotKey);
              update([]);
              tell("Imported hashes cleared.");
            } catch {
              tell("Could not clear imported hashes.");
            }
          }}
        >
          Clear imported hashes ({imported.length})
        </button>
      )}
      <p role="status">{notice}</p>
    </>
  );
}
