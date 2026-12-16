# <img src="public/mark.svg" alt="" width="36" /> Slipcheck

Create a Solana Pay invoice, share a QR code and watch for a finalized payment. You can also compare a past transfer against a freelance invoice. Slipcheck checks the wallet’s actual net credit against direct transfer instructions and an expected amount. No wallet connection, signing or outgoing transfers.

[Open Slipcheck](https://slipcheck-five.vercel.app/) · Choose the Mainnet USDC example to follow the walkthrough.

## Run

Use Node.js 22.12+ and pnpm 10.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open http://127.0.0.1:4173. Stick to the same origin to keep your local history. For development use `pnpm dev`. The production server runs the built client and read-only API together. Static hosting of dist alone omits the API. HOST and PORT override the local default. The in-memory limit is 24 requests per minute per connecting IP per process for each route group. MCP tool calls also use the invoice allowance. Plan appropriate TLS, proxy and traffic limits before a public launch.

## Solana Pay invoices

1. Open [Devnet invoices](http://127.0.0.1:4173/#invoices-devnet). Enter your receiving wallet address, a USDC amount and optionally a private invoice name and expected sender. [Mainnet invoices](http://127.0.0.1:4173/#invoices) also support SOL.
2. Share the checkout link or QR. Check the recipient and network independently. Loopback links work on this computer only. A wallet must support [Solana Pay transfer requests](https://solana.com/developers/docs/tools/solana-pay/specification/version1) and preserve the reference. Set the wallet to Devnet for test USDC. The URI has no network selector, so Slipcheck omits Devnet SOL.
3. Keep the selected invoice visible. It checks about every 10 seconds while pending and every 45 seconds after payment. Reloading the tab resumes its selected invoice using the saved local reference. The New invoice button clears this selection. Hidden tabs pause scheduled checks and resume overdue checks when visible. Only the selected invoice is monitored. There is no background worker.
4. A matching payment gives you a PDF receipt. A second successful transaction mentioning the same reference, too many candidates, or a conflicting transfer requires review. Check the signatures before taking action. A missing RPC record cannot prove nonpayment.

The invoice ID encodes normalized payment terms and a random nonce. SHA-256 binds the reference to that ID. The server searches finalized signatures, checks the compiled and parsed transaction, and requires the reference as a read-only, non-signing account on the final direct transfer. USDC must go to the recipient’s associated token account. The wallet’s net credit must match the amount exactly.

Anyone with the ID can read the amount, wallet addresses and network. Status and QR requests send it to the server. The link is unsigned and editable. Save the original ID independently. The merchant’s local name stays out of the payment link and QR. Export CSV includes names and recorded signatures for one network. It records local allocations, which can differ from the latest chain status.

## Agent quick start

[Open the public agent guide](https://slipcheck-five.vercel.app/#agents) or connect an MCP Streamable HTTP client to `https://slipcheck-five.vercel.app/api/mcp`. For local development use `http://127.0.0.1:4173` as the origin. The tools are `create_invoice`, `invoice_status` and `verify_payment`. No signing keys or account required. See [the tool contract](public/llms.txt) and [client example](tests/agents-live.ts).

This read-only Devnet example uses curl and Node. Use your own recipient before sharing any QR.

```sh
base=https://slipcheck-five.vercel.app
key=$(node -p 'crypto.randomUUID()')
invoice=$(curl -fsS "$base/api/invoices" -H "Idempotency-Key: $key" \
  -H 'Content-Type: application/json' \
  -d '{"network":"devnet","token":"USDC","amount":"0.19","recipient":"75AjMdh7Gn1TLigfze541AVJGJ4TyqBEaRZk3pozfBza"}')
id=$(node -p 'JSON.parse(process.argv[1]).request.id' "$invoice")
curl -fsS "$base/api/invoices?format=qr&id=$id" -o invoice.png
curl -fsS "$base/api/invoices?id=$id"
```

Use one random key per order. Only identical normalized terms and key produce the same ID on retry. For `pending`, wait at least `retryAfterSeconds`. For `review`, stop and inspect. Back off on 5xx and wait a minute on 429. Never fulfill on errors or a standalone `verify_payment` match.

For `paid`, compare the ID, terms and reference to your saved order. Only Mainnet payments have monetary value. Use unique constraints on both invoice ID and `settlementId` in your own durable database. Record the payment and queue fulfillment atomically. A retry must leave an existing allocation unchanged. The public invoice API is stateless. The browser uses IndexedDB to prevent double allocation across tabs and reloads on one origin. Clearing site data removes those local records. Trusted local clients can also pair with the optional ledger below.

## One-minute receipt walkthrough

1. Click **USDC** under **Live examples** on Mainnet. [This transaction on Solscan](https://solscan.io/tx/3im9Jxrjw58ogmNcmWF45BkdSchg6E7kwaCzk4B2iM9GFBFSCFsaAX1rdCs7oaZQNvm41wrxQrxZRvcHLLu2cQGS) includes multiple transfers. The example recipient received **0.19 USDC**.
2. Open **Verification details**. The source token account owner begins with `CcUUTY`. The network fee payer begins with `AgmLJB`. Copy the fee payer, select **Check sender wallet** and use it as the expected sender. The amount still matches, but Slipcheck flags a **Sender mismatch**. Try the source owner and compare. For your own invoices, get the expected sender independently from the client.
3. Set the expected amount to `0.190001`. Slipcheck reports a shortfall of one millionth of a USDC. Restore the amount and set an invoice date after the displayed block time to flag the old transfer. Export a PDF and scan its QR code.
4. Switch to **Devnet** to use a separate USDC example with no real funds. The form resets. The examples and Devnet receipts stay out of saved payments.
5. For personal use paste a transaction signature or a Solscan or Solana Explorer link. Enter the receiving wallet, asset and amount from the invoice. An optional invoice date means midnight UTC on that day. The invoice comparison runs in the browser.

The examples contain public transaction identifiers and expected inputs in src/examples.ts. Each run fetches fresh data. There is no simulated success path. Public RPC providers can throttle or prune records, especially on Devnet. For additional test funds [Circle’s faucet](https://faucet.circle.com/) supports Solana Devnet. Test tokens have no monetary value. No funding is needed for the walkthrough.

## How verification works

- The API sends the signature to Solana’s public RPC, plus PublicNode for mainnet. Setting SOLANA_RPC_URL in the server environment replaces the mainnet providers with a single configured endpoint. Never put provider credentials in the client.
- Each reader checks the selected network’s genesis hash, [finalized transaction](https://solana.com/docs/rpc/http/gettransaction) and [signature status](https://solana.com/docs/rpc/http/getsignaturestatuses) with historical search. Both records must have the same slot and successful execution. A missing or unavailable second provider leaves a visible single-source result. Wrong networks, conflicting results and failed or pending transfers do not yield a receipt.
- The browser checks the selected network’s [Circle USDC mint](https://developers.circle.com/stablecoins/usdc-contract-addresses), SPL Token program, token account owners and six decimals, or the mainnet System Program for native SOL. It compares direct transfers with net wallet changes in integer base units. Unsupported routes include recipient-signed transactions, wrapped SOL, inner-only transfers and amounts outside safe integer handling for native balances.
- **Sender check** compares the expected wallet with the source of every positive direct credit to the recipient. For USDC it uses the token account owner before the transfer and requires the same owner afterward. Closed or reassigned source accounts need manual review. For SOL it uses the transfer source. Fee sponsorship and delegated transfers can separate the funding wallet, signer and fee payer. Multiple senders cannot satisfy a single-wallet check. Both readers must agree on the funding wallets and fee payer when both respond. See [Solana token transfers](https://solana.com/developers/docs/tokens/basics/transfer-tokens).
- Receipts summarize the comparison. They are unsigned. A public signature alone does not establish payer identity or invoice intent. The QR code points to the original explorer record. The Solscan explorer link works without an API key.
- Local IndexedDB rejects duplicate saved signatures in the same browser origin. Selecting a saved receipt reruns the lookup. Without a manual export, the history is limited to this browser and origin. Test receipts are marked on screen and in PDF and text exports, with no path into saved mainnet payments.

## Sharing and duplicate checks

- Fill in the receiving wallet and amount with the signature blank to copy a request. After checking a transfer, copy a check link. Both links carry editable details in the URL fragment, including optional sender and date. Anyone with the link can read them. Neither includes your invoice reference, a verdict or proof of identity. Verify details independently and run the check again.
- Under **Saved**, export hashes to your other device, then import them there. Imported SHA-256 fingerprints warn about possible duplicate signatures without creating receipts. Import only your own files. A person who knows a signature can check for its presence. Re-export after new payments. The file supports 10,000 unique signatures. These imported hashes are local hints. They do not sync automatically.

### Pair browsers and agents on one local server

1. Run `pnpm start` and open [the checker](http://127.0.0.1:4173/), then select **Saved**. Choose **Create ledger** and **Copy pairing code**.
2. Open the same server in a second trusted browser profile. Choose **Saved**, paste the pairing code and press **Join**. The browser remembers the code. Keep it private. Anyone with the code or access to the paired profile can check and record fingerprints.
3. A linked browser checks the shared ledger for a matching Mainnet signature. Saving a receipt or recording a paid merchant invoice reserves a payment fingerprint and an invoice fingerprint in one SQLite transaction. A second client cannot record the same payment or invoice as new. A public checkout link never writes to the merchant ledger.
4. **Disconnect** stops checks on this browser. Other clients keep their access. If the server is down, linked saves stop. Reconnect and verify the result before trying again. If the shared write succeeds and local saving fails, the reservation remains. Investigate before crediting the order.

Connecting imports up to 1,000 previously recorded payments in one transaction. A conflicting allocation cancels the import. Manually imported hash files stay local. Clients use HMAC-SHA-256 to generate network-specific fingerprints. Invoice names, balances, receipt contents and the pairing code stay out of the ledger database. Ledger entries are duplicate hints supplied by trusted clients. A record alone cannot prove a payment.

The local server uses Node’s built-in SQLite module, which may emit an experimental warning. Its default file is `~/.local/share/slipcheck/payments.sqlite`. Set `SLIPCHECK_LEDGER_DIR` to a private, persistent directory outside the repository to override it. Back up both the database and your pairing code separately. This route is local to the loopback server. Separate servers, unpaired browsers, the public MCP tools and the Vercel deployment have no automatic access.

**Agent example** — In a trusted local TypeScript process, supply the pairing code through a private environment variable and pass the original stored ID. Keep both the code and derived authorization header out of logs, prompts and URLs.

```ts
import { ledgerClient } from "./src/ledger";

async function reconcileOrder(savedId: string) {
  const code = process.env.SLIPCHECK_PAIRING_CODE;
  if (!code) throw Error("Missing pairing code");
  const client = ledgerClient(code, (path, options) =>
    fetch(new URL(String(path), "http://127.0.0.1:4173"), options)
  );
  return client.recordInvoice(savedId);
}
```

`recordInvoice` checks the live status against the saved request before reserving anything. It returns `pending` or `review` without writing, `recorded` for the first reservation and `already_recorded` on replay. Stop on conflicts or errors. The client does not sign, transfer funds or fulfill orders. Keep your own durable fulfillment queue and never fulfill a real order from Devnet.

## Deployment and optional Solscan check

Import this repository as a Vite project on Vercel. The configured build produces the frontend and the Node functions under `api/` serve the two network readers, invoice endpoints and MCP. For another production domain, update the allowed public origin in `server/mcp.ts` before release. After deployment check the production domain with both commands. The second checks [llms.txt](https://slipcheck-five.vercel.app/llms.txt), initializes MCP, creates a Devnet invoice over both protocols, downloads its QR and compares both status responses. It sends no funds.

```sh
SLIPCHECK_URL=https://slipcheck-five.vercel.app pnpm test:live
SLIPCHECK_URL=https://slipcheck-five.vercel.app pnpm test:agents
```

By default only RPC readers supply transaction data. To add a Mainnet cross-check, set `SOLSCAN_API_KEY` privately on the server and redeploy. Use a key with access to [Solscan transaction detail](https://pro-api.solscan.io/pro-api-docs/v2.0/reference/v2-transaction-detail) and monitor your quota. One successful Mainnet lookup can trigger one Solscan request containing the signature. A conflicting signature, slot, block time, execution status, fee or fee payer signer check stops the receipt. Timeouts, authentication failures or unusable responses leave RPC checks active with a notice in **Verification details**. Verify both Mainnet examples display Solscan confirmation after enabling it. The RPC readers remain responsible for finality, token ownership and balances.

## Verification

```sh
pnpm lint
pnpm test
pnpm build
# With pnpm start running in another terminal
SLIPCHECK_URL=http://127.0.0.1:4173 pnpm test:live
pnpm test:agents
```

Unit tests use isolated fixtures, fake IndexedDB and temporary SQLite databases. Ledger coverage includes simultaneous claims, restarts, conflict rollback, profile isolation and unavailable readers. The separate live test reads public records on both networks and checks an exact match and a one-unit shortfall for each. It also tests the actual source and a different fee payer on both USDC examples. The agent smoke test checks REST and MCP agreement, a pending Devnet request, QR delivery and the three public comparisons. It defaults to the local server and accepts SLIPCHECK_URL. No transaction is broadcast. A fresh payment and a second payment on the same reference need a separate wallet-driven test.
