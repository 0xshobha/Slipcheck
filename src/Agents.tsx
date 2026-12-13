import { ArrowLeft, ArrowRight, Check, Copy, LoaderCircle, Play, Terminal } from "lucide-react";
import { useState } from "react";
import { examples } from "./examples";

const base = typeof location === "undefined" ? "" : location.origin;
const endpoint = `${base}/api/mcp`;
const sample = examples.find((i) => i.network === "devnet");
if (!sample) throw Error("Devnet example missing");
const payload = JSON.stringify(
  {
    network: sample.network,
    token: sample.token,
    recipient: sample.recipient,
    amount: sample.amount,
    signature: sample.signature,
  },
  null,
  2,
);
const command = `curl -sS '${base}/api/invoices?action=verify' \\
  -H 'Content-Type: application/json' \\
  -d '${payload}'`;

function CopyButton({ value }: { value: string }) {
  const [status, set] = useState("Copy");
  return (
    <button
      type="button"
      className="quiet"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Copied");
          setTimeout(() => set("Copy"), 2500);
        } catch {
          set("Select the text to copy");
        }
      }}
    >
      {status === "Copied" ? <Check /> : <Copy />}
      {status}
    </button>
  );
}

export function Agents() {
  const [output, show] = useState("");
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  async function run() {
    wait(true);
    warn("");
    show("");
    try {
      const response = await fetch("/api/invoices?action=verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(25000),
      });
      const data = await response.json();
      if (!response.ok) warn(data.error || "Cannot verify the payment. Try again later.");
      show(JSON.stringify(data, null, 2));
    } catch {
      warn("Unable to reach the API. Retry shortly.");
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <header>
        <div className="wrap row">
          <a className="brand inline" href="/">
            <img src="/mark.svg" alt="" width="42" />
            Slipcheck
          </a>
          <nav className="inline">
            <a className="quiet" href="#invoices">
              Invoices
            </a>
            <a href="/" className="outline">
              <ArrowLeft />
              Checker
            </a>
          </nav>
        </div>
      </header>
      <main className="wrap invoicePage">
        <div className="hero row">
          <div>
            <h1>Agent API</h1>
            <p className="intro">
              Create a payment request, check its status or compare a public transfer.
            </p>
          </div>
          <a href="/llms.txt" className="outline">
            Agent instructions <ArrowRight />
          </a>
        </div>
        <div className="workspace agentWorkspace">
          <div>
            <section className="invoiceList">
              <div className="row">
                <h2>Connect over MCP</h2>
                <CopyButton value={endpoint} />
              </div>
              <code className="endpoint">{endpoint}</code>
              <p>
                Choose Streamable HTTP. No API key or wallet access is required. Only send public payment
                details.
              </p>
              <div className="tools">
                <h3>create_invoice</h3>
                <p>
                  Send network, token, recipient, amount as a string and a random requestKey. Keep the
                  same key and terms for retries. Save the returned ID.
                </p>
                <h3>invoice_status</h3>
                <p>
                  Poll by ID every 10 seconds while pending. Stop on review. For paid invoices, record
                  both ID and settlementId atomically before fulfilling an order once.
                </p>
                <h3>verify_payment</h3>
                <p>
                  Compare a given signature against your terms. A match alone cannot settle a referenced
                  invoice.
                </p>
              </div>
            </section>
            <p className="message">
              Devnet accepts Circle USDC. Mainnet accepts SOL and Circle USDC. The payer approves
              transfers in an external wallet.
            </p>
          </div>
          <section className="invoiceList">
            <div className="row">
              <h2 className="inline">
                <Terminal />
                Try a live lookup
              </h2>
              <CopyButton value={command} />
            </div>
            <p>This example reads an existing Devnet transfer. No funds move.</p>
            <pre>{command}</pre>
            <button type="button" className="primary" disabled={busy} onClick={run}>
              {busy ? <LoaderCircle className="spin" /> : <Play />}Run Devnet check
            </button>
            {error && (
              <p className="message warning" role="alert">
                {error}
              </p>
            )}
            {output && (
              <div aria-live="polite">
                <div className="row apiOutput">
                  <strong>Response</strong>
                  <CopyButton value={output} />
                </div>
                <pre>{output}</pre>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
