import "@fontsource-variable/manrope";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookOpenCheck,
  Check,
  ChevronDown,
  CircleHelp,
  Clipboard,
  Clock3,
  Download,
  FileText,
  Fingerprint,
  History,
  LoaderCircle,
  LockKeyhole,
  QrCode,
  Radio,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  TriangleAlert,
  UserRoundCheck,
  Wallet,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Agents } from "./Agents";
import {
  date,
  explorer,
  type Invoice,
  mintFor,
  type Network,
  type Receipt,
  reconcile,
  signatureOf,
  type Token,
  validate,
  validKey,
  verdict,
} from "./check";
import { examples } from "./examples";
import { fingerprint, historyStore, parseSnapshot, snapshotKey } from "./history";
import { Invoices } from "./Invoices";
import { LinkedLedger } from "./LinkedLedger";
import { AllocationConflict, ledgerClient, ledgerKey, linkedCode } from "./ledger";
import { sharedInvoice } from "./links";
import { download, qr } from "./proof";
import { HistoryTransfer, Share } from "./Sharing";

const blank: Invoice = {
  signature: "",
  recipient: "",
  amount: "",
  token: "USDC",
  invoice: "",
  sender: "",
};
const short = (s: string) => (s.length > 18 ? `${s.slice(0, 7)}…${s.slice(-6)}` : s);
async function lookup(signature: string, network?: Network) {
  const response = await fetch(network === "devnet" ? "/api/devnet" : "/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signature),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error("Reader unavailable. Please try again shortly.");
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Unable to check. Retry shortly.");
  return data;
}
function Solana() {
  const gradient = useId();
  return (
    <svg width="19" height="16" viewBox="0 0 24 20" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="1" x2="0" y1="0" y2="1">
          <stop stopColor="#14ca98" />
          <stop offset="1" stopColor="#9845ff" />
        </linearGradient>
      </defs>
      <path fill={`url(#${gradient})`} d="M4 1h20l-4 4H0zm-4 7h20l4 4H4zm4 7h20l-4 4H0z" />
    </svg>
  );
}
function Coin({ token }: { token: Token }) {
  return token === "SOL" ? (
    <Solana />
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#2775ca" />
      <path
        d="M9 19a7.6 7.6 0 0 1 0-14m6 0a7.6 7.6 0 0 1 0 14m-1-9.5c0-2-4-2-4 0 0 3 4 1 4 4.3 0 2.5-4 2.5-4 0M12 6.5V8m0 8v1.5"
        fill="none"
        strokeWidth="1.4"
        stroke="white"
        strokeLinecap="round"
      />
    </svg>
  );
}
function Paper({
  input,
  r,
  busy,
  sample,
  caution,
}: {
  input: Invoice;
  r?: Receipt;
  busy: boolean;
  sample: boolean;
  caution?: string;
}) {
  const [code, setCode] = useState("");
  useEffect(() => {
    let active = true;
    setCode("");
    if (r)
      qr(r.signature, r.network)
        .then((url) => {
          if (active) setCode(url);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [r]);
  const test = input.network === "devnet";
  const status = busy ? "Checking transfer…" : !r ? "Awaiting check" : caution || verdict(r);
  const StatusIcon = busy ? LoaderCircle : !r ? Clock3 : r.matched && !caution ? Check : TriangleAlert;
  const value = r?.received || input.amount || "0.00";
  return (
    <article className={`paper ${test ? "testPaper" : ""}`}>
      <div className="row receiptHeader">
        <span className="inline">
          <img alt="" src="/mark.svg" width="21" />
          {test ? "DEVNET" : sample ? "PUBLIC EXAMPLE" : "PAYMENT RECEIPT"}
        </span>
        <span className="inline">
          <Solana /> Solana
        </span>
      </div>
      <div className="amount">
        <small>{r ? "Received" : "Expected amount"}</small>
        <div
          className={`sum ${!r && !input.amount ? "muted" : ""}`}
          style={{ fontSize: value.length > 17 ? 17 : value.length > 11 ? 23 : undefined }}
        >
          {value} <b>{input.token}</b>
        </div>
        <span className={`inline badge ${r ? (r.matched && !caution ? "good" : "bad") : ""}`}>
          <StatusIcon className={busy ? "spin" : ""} size={14} />
          {status}
        </span>
      </div>
      <dl>
        {[
          [r ? "Expected" : "Invoice", r ? `${r.amount} ${r.token}` : input.invoice],
          ...(r
            ? [["From", r.senders.length === 1 ? r.senders[0] : `${r.senders.length} wallets`]]
            : []),
          ["Recipient", input.recipient],
          ["Signature", input.signature],
          ...(r
            ? [
                ["Block time", date(r.time)],
                ...(r.invoice ? [["Invoice", r.invoice]] : []),
                ...(r.since ? [["Earliest date", r.since]] : []),
              ]
            : [
                ["Network", test ? "Solana Devnet" : "Solana Mainnet"],
                ...(input.since ? [["Earliest date", input.since]] : []),
              ]),
        ].map(([label, v]) => (
          <div className="row" key={label}>
            <dt>{label}</dt>
            <dd title={v}>{v ? shorten(label, v) : "—"}</dd>
          </div>
        ))}
      </dl>
      {r ? (
        <div className="evidence">
          {code && (
            <a href={explorer(r.signature, r.network)} target="_blank" rel="noreferrer">
              <img
                alt="QR code to view this transaction on Solscan"
                src={code}
                width="106"
                height="106"
              />
            </a>
          )}
          <div>
            <strong className="inline">
              <ShieldCheck /> Finalized · {test ? "Devnet" : "Mainnet"}
            </strong>
            <div>Slot {r.slot}</div>
            <div>
              {r.sources?.length === 2 ? "2 sources" : "Single source"} · {r.sources?.join(" + ")}
            </div>
            <a href={explorer(r.signature, r.network)} target="_blank" rel="noreferrer">
              View on Solscan <ArrowUpRight />
            </a>
          </div>
        </div>
      ) : (
        <div className="paperFoot">
          <Fingerprint /> SLIPCHECK
        </div>
      )}
    </article>
  );
}
function shorten(label: string | undefined, v: string) {
  return label === "Block time" || label === "Expected" ? v : short(v);
}

function App() {
  const [shared, setShared] = useState(() => (typeof window === "undefined" ? "" : location.hash));
  const [input, set] = useState<Invoice>(
    () => sharedInvoice(shared) ?? { ...blank, network: "mainnet" },
  );
  const [senderOpen, toggleSender] = useState(!!input.sender);
  const test = input.network === "devnet";
  const [result, show] = useState<Receipt>();
  const [error, warn] = useState("");
  const [busy, wait] = useState("");
  const [receipts, list] = useState<Receipt[]>([]);
  const [offline, unavailable] = useState(false);
  const [modal, open] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const output = useRef<HTMLDivElement>(null);
  const signature = signatureOf(input.signature, input.network);
  const sample = examples.some((i) => i.signature === signature);
  const [savedNow, setSaved] = useState(false);
  const prior = test ? undefined : receipts.find((i) => i.signature === signature);
  const [hashes, setHashes] = useState<string[]>([]);
  const [digest, setDigest] = useState<{ signature: string; hash: string }>();
  useEffect(() => {
    let active = true;
    if (!test && validKey(signature, 64) && hashes.length) {
      fingerprint(signature)
        .then((hash) => {
          if (active) setDigest({ signature, hash });
        })
        .catch(() => unavailable(true));
    }
    return () => {
      active = false;
    };
  }, [test, signature, hashes]);
  const imported = !test && digest?.signature === signature && hashes.includes(digest.hash);
  const pending = hashes.length > 0 && digest?.signature !== signature;
  const [linked, link] = useState<string | null>(null);
  const [checked, setChecked] = useState<{
    signature: string;
    code: string;
    state: "seen" | "unseen" | "offline";
  }>();
  const remote =
    linked !== null && !test && result?.matched && !prior && !imported
      ? checked?.code === linked && checked?.signature === signature
        ? checked.state
        : "pending"
      : undefined;
  useEffect(() => {
    if (linked === null || test || !result?.matched || prior || imported) return;
    let active = true;
    const check = async () => {
      try {
        const seen = await ledgerClient(linked).seen({ network: "mainnet", signature });
        if (active) setChecked({ signature, code: linked, state: seen ? "seen" : "unseen" });
      } catch {
        if (active) setChecked({ signature, code: linked, state: "offline" });
      }
    };
    void check();
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [linked, test, result, prior, imported, signature]);
  const caution =
    result?.matched && !test
      ? remote === "seen" || (prior && !savedNow)
        ? "Already recorded"
        : imported
          ? "Possible duplicate"
          : remote === "pending"
            ? "Checking duplicates…"
            : remote === "offline" || offline
              ? "Duplicate check unavailable"
              : undefined
      : undefined;
  const blocked = !!remote && remote !== "unseen";
  const reused =
    imported ||
    blocked ||
    (prior &&
      (prior.invoice !== input.invoice.trim() ||
        prior.recipient !== input.recipient.trim() ||
        prior.token !== input.token ||
        (prior.sender || "") !== (input.sender || "").trim() ||
        (prior.since !== input.since && !!(prior.since || input.since))));
  const refresh = useCallback(async () => {
    try {
      link(linkedCode());
      list(await historyStore());
      const stored = localStorage.getItem(snapshotKey);
      setHashes(stored ? parseSnapshot(stored) : []);
      unavailable(false);
    } catch {
      unavailable(true);
    }
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === ledgerKey || e.key === snapshotKey) void refresh();
    };
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", sync);
    };
  }, [refresh]);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  function clearLink() {
    if (shared) {
      window.history.replaceState(null, "", location.pathname);
      setShared("");
    }
  }
  function change(v: Partial<Invoice>) {
    clearLink();
    if (v.network) toggleSender(false);
    setSaved(false);
    set((i) => ({ ...i, ...v }));
    show(undefined);
    warn("");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    await verify(input);
  }
  async function verify(draft: Invoice) {
    if (busy) return;
    clearLink();
    setSaved(false);
    warn("");
    show(undefined);
    const value: Invoice = {
      signature: signatureOf(draft.signature, draft.network),
      network: draft.network ?? "mainnet",
      recipient: draft.recipient.trim(),
      sender: draft.sender?.trim() || "",
      amount: draft.amount.trim(),
      token: draft.token,
      invoice: draft.invoice.trim(),
      since: draft.since || "",
    };
    setChecked(undefined);
    set(value);
    toggleSender(!!value.sender);
    const issue = validate(value);
    if (issue) {
      warn(issue);
      return;
    }
    wait("check");
    try {
      const r = reconcile(value, await lookup(value.signature, value.network));
      show(r);
      if (window.innerWidth < 790 || window.innerHeight < 800)
        requestAnimationFrame(() =>
          output.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        );
    } catch (e) {
      warn(
        e instanceof TypeError || e instanceof DOMException
          ? "Could not reach the Solana reader. Check your connection and retry."
          : e instanceof Error
            ? e.message
            : "Unable to verify this transfer.",
      );
    } finally {
      wait("");
    }
  }
  async function save() {
    if (!result?.matched || prior || imported || pending || sample || test || offline || blocked) return;
    wait("save");
    try {
      const stored = localStorage.getItem(snapshotKey);
      if (stored && parseSnapshot(stored).includes(await fingerprint(result.signature)))
        throw Error("Signature found in imported history.");
      if (linked !== linkedCode()) throw Error("Ledger changed. Check the payment again.");
      list(await historyStore(result));
      setSaved(true);
      warn("");
    } catch (e) {
      if (linked)
        setChecked({
          signature,
          code: linked,
          state: e instanceof AllocationConflict ? "seen" : "offline",
        });
      warn(e instanceof Error ? e.message : "Could not save.");
      await refresh();
    } finally {
      wait("");
    }
  }
  async function pdf() {
    if (!result || reused) return;
    wait("pdf");
    try {
      const { makePdf } = await import("./pdf");
      const bytes = await makePdf(result, sample);
      download(result, sample, new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
      warn("");
    } catch {
      warn("Could not create a PDF. Try the text download.");
    } finally {
      wait("");
    }
  }
  async function paste(key: "signature" | "recipient" | "sender") {
    try {
      change({ [key]: (await navigator.clipboard.readText()).trim() });
    } catch {
      warn("Clipboard unavailable. Paste directly into the field.");
    }
  }
  return (
    <>
      <header>
        <div className="wrap row">
          <div className="brand inline">
            <img alt="" src="/mark.svg" width="42" />
            Slipcheck
          </div>
          <nav className="inline">
            <a className="quiet payNav" href={test ? "#invoices-devnet" : "#invoices"}>
              <QrCode />
              Invoices
            </a>
            <button type="button" aria-label="How it works" onClick={() => open("How it works")}>
              <CircleHelp /> <span>How it works</span>
            </button>
            <button
              className="outline"
              type="button"
              disabled={!!busy}
              onClick={() => open("Saved receipts")}
            >
              <History /> Saved <b>{receipts.length}</b>
            </button>
          </nav>
        </div>
      </header>
      <main className="wrap">
        <div className="hero row">
          <div>
            <div className="title row">
              <h1>Check a payment</h1>
              <fieldset className="netSwitch inline" aria-label="Solana network">
                {(["mainnet", "devnet"] as const).map((network) => (
                  <button
                    type="button"
                    key={network}
                    disabled={!!busy}
                    aria-pressed={input.network === network}
                    onClick={() => {
                      if (network !== input.network) change({ ...blank, since: "", network });
                    }}
                  >
                    {network === "devnet" ? "Devnet" : "Mainnet"}
                  </button>
                ))}
              </fieldset>
            </div>
            <p className="intro">Match a Solana transfer to your invoice.</p>
          </div>
          <div className="examples inline">
            <span>{test ? "Live example" : "Live examples"}</span>
            {examples
              .filter((i) => i.network === input.network)
              .map((i) => (
                <button
                  key={i.token}
                  type="button"
                  disabled={!!busy}
                  className="outline"
                  aria-label={`Try live ${i.token} example on ${i.network}`}
                  onClick={() => verify({ ...i })}
                >
                  <Coin token={i.token} />
                  {i.token}
                  <ArrowUpRight />
                </button>
              ))}
          </div>
        </div>
        <div className="workspace">
          <form onSubmit={submit}>
            {shared && (
              <p className="message warning">
                {sharedInvoice(shared)
                  ? "Shared details are editable. Confirm the wallet and amount independently before checking."
                  : "Invalid shared link. Enter the payment details manually."}
              </p>
            )}
            <fieldset disabled={!!busy}>
              <div className="row section">
                <h2>Payment details</h2>
                {input.signature ||
                input.recipient ||
                input.amount ||
                input.invoice ||
                input.since ||
                input.sender ? (
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => change({ ...blank, since: "", network: input.network })}
                  >
                    <RotateCcw />
                    Reset
                  </button>
                ) : (
                  <span className="readOnly inline">
                    <LockKeyhole /> Read-only
                  </span>
                )}
              </div>
              {(["signature", "recipient"] as const).map((k) => (
                <div className="field" key={k}>
                  <label htmlFor={k}>
                    {k === "signature" ? "Transaction signature" : "Recipient wallet"}
                  </label>
                  <div className="control">
                    {k === "signature" ? <ScanLine /> : <Wallet />}
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      id={k}
                      value={input[k]}
                      onChange={(e) => change({ [k]: e.target.value })}
                      placeholder={
                        k === "signature" ? "Signature or Solscan link" : "Receiving wallet address"
                      }
                    />
                    <button
                      aria-label={`Paste ${k}`}
                      title="Paste"
                      type="button"
                      onClick={() => paste(k)}
                    >
                      <Clipboard />
                    </button>
                  </div>
                </div>
              ))}
              <div className="fields">
                <div className="field">
                  <label htmlFor="amount">Expected amount</label>
                  <div className="control">
                    <input
                      type="text"
                      inputMode="decimal"
                      id="amount"
                      maxLength={30}
                      value={input.amount}
                      onChange={(e) => change({ amount: e.target.value })}
                      placeholder="0.00"
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="token">Token</label>
                  <div className="control token">
                    <Coin token={input.token} />
                    {test ? (
                      <input id="token" readOnly value="USDC" />
                    ) : (
                      <>
                        <select
                          id="token"
                          value={input.token}
                          onChange={(e) => change({ token: e.target.value as Token })}
                        >
                          <option>USDC</option>
                          <option>SOL</option>
                        </select>
                        <ChevronDown />
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="fields extras">
                <div className="field">
                  <label htmlFor="invoice">
                    Invoice reference <span>Optional</span>
                  </label>
                  <div className="control">
                    <FileText />
                    <input
                      id="invoice"
                      placeholder="e.g. INV-001"
                      maxLength={48}
                      value={input.invoice}
                      onChange={(e) => change({ invoice: e.target.value })}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="since">
                    Invoice date <span>Optional · UTC</span>
                  </label>
                  <div className="control">
                    <input
                      id="since"
                      type="date"
                      max="9999-12-31"
                      value={input.since || ""}
                      onChange={(e) => change({ since: e.target.value })}
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="quiet senderSwitch"
                aria-expanded={senderOpen}
                aria-controls="wallet-check"
                onClick={() => {
                  if (senderOpen && input.sender) change({ sender: "" });
                  toggleSender(!senderOpen);
                }}
              >
                <UserRoundCheck /> {senderOpen ? "Remove sender check" : "Check sender wallet"}{" "}
                <ChevronDown />
              </button>
              <div className="field" id="wallet-check" hidden={!senderOpen}>
                <label htmlFor="sender">
                  Expected sender <span>Optional</span>
                </label>
                <div className="control">
                  <Wallet />
                  <input
                    id="sender"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Sending wallet address"
                    value={input.sender ?? ""}
                    onChange={(e) => change({ sender: e.target.value })}
                  />
                  <button
                    aria-label="Paste sender"
                    title="Paste"
                    type="button"
                    onClick={() => paste("sender")}
                  >
                    <Clipboard />
                  </button>
                </div>
              </div>
              <button className="primary" type="submit">
                {busy === "check" ? (
                  <>
                    <LoaderCircle className="spin" /> Checking transfer…
                  </>
                ) : (
                  <>
                    Check payment <ArrowRight />
                  </>
                )}
              </button>
              {!input.signature && !validate(input, false) && <Share value={input} />}
              {result && !reused && <Share value={result} />}
            </fieldset>
            {error && (
              <p role="alert" className="message warning">
                {error}
                {validKey(signature, 64) && (
                  <a href={explorer(signature, input.network)} target="_blank" rel="noreferrer">
                    Review on Solscan <ArrowUpRight />
                  </a>
                )}
              </p>
            )}
            <p className="privacy inline">
              <LockKeyhole />
              {linked && !test
                ? "Shared duplicate checks enabled"
                : "Only the signature is sent for verification."}
            </p>
          </form>
          <div className="preview" ref={output} aria-live="polite">
            <div className="row previewHead">
              <h2>{result ? "Payment result" : "Receipt preview"}</h2>
              <span className="inline previewTag">
                <Radio /> {test ? "Devnet" : "Mainnet"}
              </span>
            </div>
            <Paper caution={caution} input={input} r={result} busy={busy === "check"} sample={sample} />
            {prior &&
              (savedNow ? (
                <p className="message">Saved in this browser. You can reopen it under Saved.</p>
              ) : (
                <p className="message warning">
                  Already saved {prior.invoice ? `for ${prior.invoice}` : "on this device"}. Do not count
                  this signature twice.
                </p>
              ))}
            {imported && (
              <p className="message warning">
                Found in imported history. Verify your records before counting this payment again.
              </p>
            )}
            {remote && (
              <p role="status" className={blocked ? "message warning" : "message"}>
                {remote === "seen"
                  ? "Already recorded in the shared ledger. Do not count this payment twice."
                  : remote === "offline"
                    ? "Shared duplicate check unavailable. Recheck before saving."
                    : remote === "pending"
                      ? "Checking the shared ledger…"
                      : "No matching payment in the shared ledger."}
              </p>
            )}
            {offline && (
              <p className="message warning">
                Device storage unavailable. Duplicate checks are disabled.
              </p>
            )}
            {result ? (
              <div className="actions">
                <div className="inline">
                  {!reused && (
                    <>
                      <button disabled={!!busy} type="button" className="outline pdf" onClick={pdf}>
                        {busy === "pdf" ? <LoaderCircle className="spin" /> : <Download />}Download PDF
                      </button>
                      <button type="button" className="outline" onClick={() => download(result, sample)}>
                        <ArrowDownToLine />
                        TXT
                      </button>
                    </>
                  )}
                  {result.matched &&
                    !test &&
                    !sample &&
                    !prior &&
                    !imported &&
                    !pending &&
                    !offline &&
                    !blocked && (
                      <button className="outline" type="button" disabled={!!busy} onClick={save}>
                        <Bookmark />
                        Save
                      </button>
                    )}
                </div>
                <button
                  type="button"
                  className="proofDetails"
                  onClick={() => open("Verification details")}
                >
                  <BookOpenCheck />
                  Verification details
                </button>
              </div>
            ) : (
              <p className="note inline">
                <ShieldCheck />
                Checks finality, recipient and exact amount
              </p>
            )}
          </div>
        </div>
        <a href="#agents" className="agentLink">
          Build with the agent API <ArrowUpRight />
        </a>
      </main>
      <dialog ref={dialog} onClose={() => open("")} aria-label={modal}>
        <div className="row">
          <h2>{modal}</h2>
          <button type="button" aria-label="Close" onClick={() => open("")}>
            <X />
          </button>
        </div>
        {modal === "Verification details" && result ? (
          <div className="proofView">
            <h3>{verdict(result)}</h3>
            <p>
              {test
                ? "Live Devnet data from the Solana reader. This comparison has no monetary value."
                : result.sources?.length === 2
                  ? "Both readers agree on the signature, slot, block time and net credit."
                  : "Only one reader returned a verified transfer. Compare it with Solscan before accepting."}
            </p>
            <p>
              Checked {date(result.checkedAt)} via {result.sources?.join(" and ")}.
            </p>
            {result.solscan && (
              <p>
                {result.solscan === "confirmed"
                  ? "Solscan also confirms the signature, slot, time, success, fee and fee payer’s signer status."
                  : "Solscan API unavailable. This check used Solana RPC data only."}
              </p>
            )}
            <h3>{result.token === "SOL" ? "Sending wallet" : "Source token account owner"}</h3>
            {result.senders.map((s) => (
              <div key={s}>
                <code>{s}</code>
              </div>
            ))}
            {result.sender && (
              <>
                <h3>Expected sender</h3>
                <code>{result.sender}</code>
              </>
            )}
            <h3>Network fee payer</h3>
            <code>{result.feePayer}</code>
            <p>
              The fee payer can differ from the wallet that funded the transfer. A wallet match alone
              cannot establish who paid or why.
            </p>
            <h3>Recipient</h3>
            <code>{result.recipient}</code>
            {result.token === "USDC" && (
              <>
                <h3>Circle USDC mint · {test ? "Devnet" : "Mainnet"}</h3>
                <code>{mintFor(result.network)}</code>
              </>
            )}
            <h3>Signature</h3>
            <code>{result.signature}</code>
            <h3>Credited amount</h3>
            <p>
              {result.received} {result.token} from direct transfers, confirmed by the net change in the
              recipient’s balance.
            </p>
            <p>
              The QR code opens the public transaction. Invoice details and the exported document are
              unsigned.
            </p>
            <a target="_blank" rel="noreferrer" href={explorer(result.signature, result.network)}>
              Open Solscan <ArrowUpRight />
            </a>
          </div>
        ) : modal === "How it works" ? (
          <>
            <h3>1. Start with the signed transfer</h3>
            <p>
              Paste the public transaction signature. Enter the receiving wallet and amount from your
              invoice. For USDC, use the wallet owner address. If you know the sending wallet, add it to
              check the source of the funds.
            </p>
            <h3>2. Compare the credit</h3>
            <p>
              Slipcheck reads finalized data from the selected network and compares direct SOL or Circle
              USDC transfers with the wallet’s net balance change. Swaps and complex routes may need
              manual review.
            </p>
            <h3>3. Share a request or check</h3>
            <p>
              Enter a wallet and amount with the signature blank to copy a request. After checking, copy
              a link to let someone run their own check. Anyone with the link can see and change these
              details.
            </p>
            <h3>4. Keep a record</h3>
            <p>
              Solana receives the public signature. Mainnet also checks PublicNode by default. Devnet
              uses tokens with no monetary value. Only personal mainnet matches can be saved. An optional
              invoice date sets the earliest acceptable block time to midnight UTC. Saving stores the
              receipt in this browser. Duplicate warnings cover local saves, imported signature hashes
              and any linked ledger. Download your records before clearing browser data.
            </p>
          </>
        ) : (
          <>
            <p>
              {offline
                ? "Storage unavailable."
                : receipts.length
                  ? "Mainnet payments stored in this browser only. Select a receipt to recheck it live."
                  : "No saved receipts yet. Check a payment and save a matching receipt here."}
            </p>
            {!offline && modal === "Saved receipts" && <LinkedLedger onChange={refresh} />}
            {!offline && <HistoryTransfer receipts={receipts} imported={hashes} update={setHashes} />}
            {receipts.map((r) => (
              <button
                type="button"
                className="row saved"
                key={r.signature}
                onClick={() => {
                  open("");
                  if (r.invoiceId) location.hash = `pay=${r.invoiceId}`;
                  else void verify(r);
                }}
              >
                <span>{short(r.invoice || r.signature)}</span>
                {r.received} {r.token}
                <ArrowUpRight />
              </button>
            ))}
          </>
        )}
      </dialog>
    </>
  );
}
function Root() {
  const [page, setPage] = useState(location.hash);
  useEffect(() => {
    const navigate = () => {
      window.scrollTo(0, 0);
      setPage(location.hash);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  if (page === "#agents") return <Agents />;
  return page.startsWith("#pay=") || page === "#invoices" || page === "#invoices-devnet" ? (
    <Invoices key={page} />
  ) : (
    <App key={page} />
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(<Root />);
