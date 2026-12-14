import { Copy, Link2 } from "lucide-react";
import { useEffect, useState } from "react";
import { bills, historyStore } from "./history";
import { type Allocation, ledgerClient, ledgerKey, linkedCode } from "./ledger";
import { newKey } from "./pay";

export function LinkedLedger({ onChange }: { onChange: () => void }) {
  const [code, setCode] = useState(linkedCode);
  const [typed, type] = useState("");
  const [notice, tell] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === ledgerKey || event.key === null) {
        setCode(linkedCode());
        tell("Ledger settings changed in another tab.");
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return null;
  async function link(action: "create" | "join") {
    wait(true);
    tell("");
    try {
      if (linkedCode() !== null) throw Error("Another tab linked a ledger. Reopen Saved.");
      const value = action === "create" ? `slip_${newKey()}` : typed.trim();
      const client = ledgerClient(value);
      const rows: Allocation[] = (await historyStore()).map((r) => ({
        signature: r.signature,
        network: "mainnet",
        invoiceId: r.invoiceId,
      }));
      for (const i of await bills()) {
        if (i.network === "devnet" && i.claim)
          rows.push({ network: i.network, signature: i.claim.slice(7), invoiceId: i.id });
      }
      await client.link(action, rows);
      localStorage.setItem(ledgerKey, value);
      setCode(value);
      onChange();
      type("");
      tell(`Linked with ${rows.length} saved payments. Keep the pairing code private.`);
    } catch (e) {
      tell(e instanceof Error ? e.message : "Could not link this browser.");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="linkLedger">
      <h3>Shared duplicate checks</h3>
      {code ? (
        <>
          <p>
            Linked to this server. Anyone with the code or access to this browser can check and record
            payment fingerprints.
          </p>
          <div className="transfer">
            <button
              className="outline"
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  tell("Code copied. Paste it in Saved on a trusted browser using this server.");
                } catch {
                  tell("Allow clipboard access to copy the pairing code.");
                }
              }}
            >
              <Copy />
              Copy pairing code
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                if (
                  !window.confirm(
                    "Stop shared duplicate checks on this browser? Keep a copy of your pairing code to reconnect.",
                  )
                )
                  return;
                localStorage.removeItem(ledgerKey);
                setCode(null);
                onChange();
                tell("Disconnected here. Shared fingerprints remain on the server.");
              }}
            >
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Connect trusted browsers on this local server. Linking shares private fingerprints of saved
            and future payments. Receipts and names stay here. This browser remembers the code.
          </p>
          <div className="transfer">
            <button type="button" className="outline" disabled={busy} onClick={() => link("create")}>
              <Link2 />
              Create ledger
            </button>
          </div>
          <div className="linkJoin">
            <input
              type="password"
              aria-label="Pairing code"
              placeholder="Pairing code"
              autoComplete="off"
              value={typed}
              disabled={busy}
              onChange={(e) => type(e.target.value)}
            />
            <button
              type="button"
              className="outline"
              disabled={busy || !typed.trim()}
              onClick={() => link("join")}
            >
              Join
            </button>
          </div>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
