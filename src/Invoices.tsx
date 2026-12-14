import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CodeXml,
  Copy,
  Download,
  FileText,
  Link2,
  LockKeyhole,
  Plus,
  QrCode,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { explorer, type Network, type Token, validate } from "./check";
import { type Bill, bills, invoiceCsv } from "./history";
import {
  createRequest,
  decodeRequest,
  newKey,
  type PayStatus,
  type RequestInfo,
  verifiedPayment,
} from "./pay";
import { download } from "./proof";

function CopyButton({ text, title }: { text: string; title: string }) {
  const [mode, set] = useState("");
  return (
    <>
      <button
        className="outline"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            set("copied");
            setTimeout(() => set(""), 2000);
          } catch {
            set("manual");
          }
        }}
      >
        {mode === "copied" ? (
          <>
            <Check />
            Copied
          </>
        ) : (
          <>
            {title.includes("link") ? <Link2 /> : <Copy />}
            {title}
          </>
        )}
      </button>
      {mode === "manual" && (
        <input readOnly value={text} aria-label="Copy this link" onFocus={(e) => e.target.select()} />
      )}
    </>
  );
}

function Facts({ request }: { request: RequestInfo }) {
  return (
    <div className="payFacts">
      <span>Recipient wallet</span>
      <code>{request.recipient}</code>
      {request.sender && (
        <>
          <span>Expected sender</span>
          <code>{request.sender}</code>
        </>
      )}
      <span>Solana Pay reference</span>
      <code>{request.reference}</code>
    </div>
  );
}
function DownloadCode({ request }: { request: RequestInfo }) {
  return (
    <a
      className="outline"
      download={`slipcheck-${request.network}-${request.reference.slice(0, 8)}.png`}
      href={request.qrPath}
    >
      <Download />
      QR code
    </a>
  );
}
function Payment({
  request,
  bill,
  onList,
  onState,
}: {
  request: RequestInfo;
  bill?: Bill;
  onList: (items: Bill[]) => void;
  onState: (state: string) => void;
}) {
  const [status, display] = useState<PayStatus>();
  const [error, warn] = useState("");
  const [working, wait] = useState(false);
  const [tick, retry] = useState(0);
  const [downloadError, failed] = useState(false);
  const [broken, setBroken] = useState(false);
  const dev = request.network === "devnet";
  const link = `${window.location.origin}/#pay=${request.id}`;
  const ref = bill?.id;
  const name = bill?.invoice;
  const claim = bill?.claim;
  const created = bill?.created;
  const observed = useRef(false);
  useEffect(() => {
    if (tick > 0) setBroken(false);
    let stopped = false;
    let timer: number | undefined;
    let suspended = false;
    const resume = () => {
      if (suspended && !document.hidden) {
        suspended = false;
        void poll();
      }
    };
    const abort = new AbortController();
    async function poll() {
      if (stopped) return;
      if (document.hidden) {
        suspended = true;
        return;
      }
      wait(true);
      let delay = 10000;
      try {
        const response = await fetch(`/api/invoices?id=${request.id}`, {
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(23000)]),
        });
        if (!response.ok) {
          if (response.status === 429) delay = 60000;
          throw Error(
            response.status === 429
              ? "Rate limited. Retrying in a minute."
              : "Network check unavailable. Retrying automatically.",
          );
        }
        const result: PayStatus = await response.json();
        if (
          result.request?.id !== request.id ||
          result.request.reference !== request.reference ||
          !["pending", "review", "paid"].includes(result.state)
        )
          throw Error("Inconsistent invoice response.");
        if (stopped) return;
        if (result.state !== "pending") observed.current = true;
        if (result.state === "pending" && (observed.current || claim)) {
          display(undefined);
          warn(
            "A previous payment record is unavailable. Review the transfer before accepting another payment.",
          );
          onState("review");
          return;
        }
        if (result.state === "paid") {
          const receipt = verifiedPayment(request, result);
          if (ref && created) {
            const list = await bills({ ...request, invoice: name || "", created, claim }, receipt);
            if (!stopped) onList(list);
          }
        }
        if (stopped) return;
        warn("");
        display(result);
        onState(result.state);
        if (result.state === "review") return;
        if (result.state === "paid") delay = 45000;
      } catch (e) {
        if (stopped) return;
        display(undefined);
        onState("error");
        warn(
          e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
            ? e.message
            : "Could not reach the reader. Retrying automatically.",
        );
        delay = Math.max(delay, 20000);
      } finally {
        if (!stopped) wait(false);
      }
      timer = window.setTimeout(poll, delay);
    }
    document.addEventListener("visibilitychange", resume);
    void poll();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", resume);
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [request, ref, created, name, onList, tick, claim, onState]);
  const receipt = status?.receipt;
  const paid = !error && status?.state === "paid" && receipt;
  const pending = !error && status?.state === "pending" && !claim;
  const review = !error && status?.state === "review";
  const message = error || (review ? status?.reason : "");
  return (
    <section className="preview payView">
      <div className="row previewHead">
        <h2>{name || "Solana Pay"}</h2>
        <span className="previewTag">{request.network}</span>
      </div>
      <div className="payCard">
        <div className="payAmount">
          {request.amount} <span>{request.token}</span>
        </div>
        <div role="status" className={`payStatus ${paid ? "settled" : message ? "alert" : ""}`}>
          {paid
            ? dev
              ? "Devnet transfer confirmed"
              : "Payment confirmed"
            : error?.includes("Retrying")
              ? "Check interrupted"
              : message
                ? "Review required"
                : pending
                  ? "Waiting for payment"
                  : "Checking the network…"}
        </div>
        {dev && <p className="dev">Devnet USDC · No monetary value</p>}
        {pending && (
          <>
            {!broken && (
              <img
                className="payQR"
                alt="Scan with a Solana Pay wallet"
                src={request.qrPath}
                width="230"
                height="230"
                onError={() => setBroken(true)}
              />
            )}
            <p>
              {broken
                ? "QR unavailable. Use the wallet link."
                : dev
                  ? "Switch your wallet to Devnet before scanning."
                  : "Scan with a Solana Pay wallet on Mainnet."}
            </p>
            <a className="primary" href={request.paymentUri}>
              Open in wallet <ArrowUpRight />
            </a>
          </>
        )}
        {message && <p className="message warning">{message}</p>}
        {paid && (
          <>
            <p>
              Finalized in slot {paid.slot} · {paid.sources?.join(" + ")}
            </p>
            <p>Funding wallet</p>
            <code>{paid.senders.join(", ")}</code>
            <button
              className="primary"
              type="button"
              onClick={async () => {
                try {
                  const { makePdf } = await import("./pdf");
                  const r = { ...paid, invoice: name || "" };
                  download(
                    r,
                    false,
                    new Blob([new Uint8Array(await makePdf(r, false))], { type: "application/pdf" }),
                  );
                } catch {
                  failed(true);
                }
              }}
            >
              <Download />
              Receipt PDF
            </button>
            {downloadError && (
              <button type="button" className="quiet" onClick={() => download(paid, false)}>
                PDF unavailable · Download text
              </button>
            )}
          </>
        )}
        {!bill && <Facts request={request} />}
        {status?.signatures.map((sig, n) => (
          <a
            className="txLink"
            href={explorer(sig, request.network)}
            target="_blank"
            rel="noreferrer"
            key={sig}
          >
            Transaction {n + 1} on Solscan <ArrowUpRight />
          </a>
        ))}
        {paid && <p>Watching for additional transfers while open.</p>}
        {pending && <p>Checks automatically while open. Wait for finality before retrying a payment.</p>}
      </div>
      <div className="payControls">
        {!bill && <CopyButton text={link} title={paid ? "Copy receipt link" : "Copy invoice link"} />}
        {pending && !broken && !bill && <DownloadCode request={request} />}
        <button className="recheck" type="button" disabled={working} onClick={() => retry((n) => n + 1)}>
          <RefreshCw className={working ? "spin" : ""} />
          Recheck
        </button>
      </div>
    </section>
  );
}

export function Invoices() {
  const shared = location.hash.startsWith("#pay=");
  const network: Network = location.hash === "#invoices-devnet" ? "devnet" : "mainnet";
  const [token, asset] = useState<Token>("USDC");
  const [state, report] = useState("");
  const [records, list] = useState<Bill[]>([]);
  const [selected, show] = useState<RequestInfo>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const [draft, reset] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const dev = network === "devnet";
  const local = records.find((i) => i.id === selected?.id);
  const select = useCallback((r: RequestInfo) => {
    // Remember only the reference on this history entry. Sharing the URL must
    // never expose the merchant's selection or turn checkout into a local bill.
    history.replaceState({ ...history.state, slipcheckReference: r.reference }, "");
    report("");
    show(r);
    warn("");
    if (innerWidth < 790) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "start" }));
  }, []);
  useEffect(() => {
    let active = true;
    const restore = history.state?.slipcheckReference;
    const read = async (initial = false) => {
      try {
        if (shared) {
          const request = await decodeRequest(location.hash.slice(5));
          if (active) show(request);
          return;
        }
        const saved = await bills();
        if (!active) return;
        list(saved);
        if (initial && restore && history.state?.slipcheckReference === restore) {
          const last = saved.find((r) => r.network === network && r.reference === restore);
          if (last) select(last);
        }
      } catch {
        if (!active) return;
        warn(
          shared
            ? "Invalid invoice link. Ask the sender for a new link."
            : "Unable to open your saved invoices. Allow browser storage and reload.",
        );
      }
    };
    const refresh = () => void read();
    void read(true);
    if (!shared) window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [network, select, shared]);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || selected) return;
    wait(true);
    const data = new FormData(e.currentTarget);
    const field = (key: string) => String(data.get(key) || "").trim();
    const invoice = field("invoice");
    try {
      const i = {
        recipient: field("recipient"),
        amount: field("amount"),
        sender: field("sender"),
        token,
        network,
      };
      const issue = validate({ ...i, signature: "", invoice }, false);
      if (issue) throw Error(issue);
      if (
        invoice &&
        records.some((r) => r.network === network && r.invoice.toLowerCase() === invoice.toLowerCase())
      )
        throw Error("This invoice name is already in use. Open the existing invoice below.");
      const r = await createRequest(i, newKey());
      const entry = { ...r, created: Date.now(), invoice: invoice || `INV-${r.reference.slice(0, 8)}` };
      list(await bills(entry));
      select(entry);
    } catch (err) {
      warn(err instanceof Error ? err.message : "Invoice creation failed. Check browser storage.");
    } finally {
      wait(false);
    }
  }
  const current = records.filter((r) => r.network === network);
  function exportList() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([invoiceCsv(current, network)], { type: "text/csv;charset=utf-8" }),
    );
    a.download = `slipcheck-${network}-invoices.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function fresh() {
    history.replaceState({ ...history.state, slipcheckReference: null }, "");
    show(undefined);
    warn("");
    asset("USDC");
    reset((n) => n + 1);
  }
  return (
    <>
      <header>
        <div className="wrap row">
          <a href="/" className="brand inline">
            <img alt="" src="/mark.svg" width="42" />
            Slipcheck
          </a>
          <nav className="inline">
            <a className="quiet" href="#agents">
              <CodeXml />
              Agents
            </a>
            <a className="outline" href="/">
              <ArrowLeft />
              Checker
            </a>
          </nav>
        </div>
      </header>
      <main className={`wrap invoicePage${shared ? " checkout" : ""}`}>
        <div className="hero row">
          <div>
            <div className="title row">
              <h1>{shared ? "Payment request" : "Invoices"}</h1>
              {!shared && (
                <fieldset className="netSwitch inline" aria-label="Invoice network">
                  {(["mainnet", "devnet"] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={busy}
                      aria-pressed={network === n}
                      onClick={() => {
                        if (network !== n)
                          location.hash = n === "devnet" ? "invoices-devnet" : "invoices";
                      }}
                    >
                      {n === "mainnet" ? "Mainnet" : "Devnet"}
                    </button>
                  ))}
                </fieldset>
              )}
            </div>
            <p className="intro">
              {shared
                ? "Verify the wallet, amount and network with the sender before paying."
                : "Request a payment and track it by its Solana Pay reference."}
            </p>
          </div>
          {!shared && selected && (
            <button type="button" className="outline" onClick={fresh}>
              <Plus />
              New invoice
            </button>
          )}
        </div>
        <div className={shared ? "" : "workspace"}>
          {!shared && (
            <div className="payLeft">
              {!selected && (
                <form key={draft} onSubmit={create}>
                  <h2>Create invoice</h2>
                  <fieldset disabled={busy}>
                    <div className="field">
                      <label htmlFor="invoice">
                        Invoice name <span>Private · Optional</span>
                      </label>
                      <div className="control">
                        <FileText />
                        <input
                          name="invoice"
                          id="invoice"
                          maxLength={48}
                          placeholder="e.g. Design milestone 1"
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="recipient">Recipient wallet</label>
                      <div className="control">
                        <Wallet />
                        <input
                          id="recipient"
                          name="recipient"
                          placeholder="Your Solana wallet address"
                          spellCheck={false}
                          autoComplete="off"
                          required
                        />
                      </div>
                    </div>
                    <div className="fields">
                      <div className="field">
                        <label htmlFor="amount">Amount</label>
                        <div className="control">
                          <input
                            name="amount"
                            id="amount"
                            inputMode="decimal"
                            maxLength={30}
                            placeholder="0.00"
                            required
                          />
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="token">Token</label>
                        <div className="control token">
                          <span>◎</span>
                          <select
                            id="token"
                            value={token}
                            onChange={(e) => asset(e.target.value as Token)}
                          >
                            <option>USDC</option>
                            {!dev && <option>SOL</option>}
                          </select>
                        </div>
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="sender">
                        Expected sender <span>Optional · Included in link</span>
                      </label>
                      <div className="control">
                        <Wallet />
                        <input
                          id="sender"
                          name="sender"
                          placeholder="Client’s wallet address"
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </div>
                    </div>
                    <button className="primary" type="submit">
                      <QrCode />
                      Create {dev ? "Devnet " : ""}invoice
                    </button>
                  </fieldset>
                  <p className="privacy inline">
                    <LockKeyhole />
                    No wallet connection needed
                  </p>
                </form>
              )}
              {error && (
                <p role="alert" className="message warning">
                  {error}
                </p>
              )}
              {local && selected && (
                <section className="invoiceList details">
                  <div className="row">
                    <h2>{local.invoice}</h2>
                    <span>{network}</span>
                  </div>
                  <p>Created {new Date(local.created).toLocaleString()}</p>
                  <Facts request={selected} />
                  <div className="inline sendButtons">
                    <CopyButton
                      text={`${location.origin}/#pay=${local.id}`}
                      title={state === "paid" ? "Copy receipt link" : "Copy invoice link"}
                    />
                    {state === "pending" && !local.claim && <DownloadCode request={selected} />}
                  </div>
                  <p>
                    Anyone with the link can see these details and recheck the transfer. The invoice name
                    stays private.
                  </p>
                </section>
              )}
              <section className="invoiceList">
                <div className="row ledgerTitle">
                  <h2>On this device</h2>
                  {current.length > 0 && (
                    <button type="button" className="quiet" onClick={exportList}>
                      <Download />
                      Export CSV
                    </button>
                  )}
                </div>
                <p>
                  {current.length
                    ? "Open an invoice to resume live checks. CSV includes private names and recorded signatures."
                    : "New invoices will appear here. Keep this browser’s data to retain your invoice list."}
                </p>
                {current.map((r) => (
                  <button
                    className="saved row"
                    key={r.id}
                    type="button"
                    aria-pressed={selected?.id === r.id}
                    onClick={() => {
                      if (selected?.id !== r.id) select(r);
                    }}
                  >
                    <span>
                      {r.invoice}
                      <small>
                        {selected?.id === r.id && state === "pending" && !r.claim
                          ? "Monitoring"
                          : selected?.id === r.id && state === "review"
                            ? "Review"
                            : r.claim
                              ? "Recorded"
                              : "Open to check"}{" "}
                        · {new Date(r.created).toLocaleDateString()}
                      </small>
                    </span>
                    <b>
                      {r.amount} {r.token}
                    </b>
                  </button>
                ))}
              </section>
            </div>
          )}
          <div className="invoicePanel" ref={panel}>
            {selected ? (
              <Payment
                key={selected.id}
                request={selected}
                bill={local}
                onList={list}
                onState={report}
              />
            ) : shared ? (
              <p className="message">{error || "Reading invoice…"}</p>
            ) : (
              <section className="preview payEmpty">
                <div className="row previewHead">
                  <h2>Payment request</h2>
                  <span className="previewTag">{network}</span>
                </div>
                <div className="payCard">
                  <QrCode className="emptyIcon" />
                  <h2>Your QR code</h2>
                  <p>
                    Enter your payment details to generate a unique QR code and a shareable checkout
                    link.
                  </p>
                </div>
                <p>
                  Only a finalized transfer matching the reference, recipient, token and amount can
                  settle an invoice.
                </p>
              </section>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
