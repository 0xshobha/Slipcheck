# <img src="public/mark.svg" alt="" width="36" /> Slipcheck

Compare a freelance invoice with a finalized Solana transfer. Slipcheck checks the wallet’s actual net credit against direct transfer instructions and an expected amount. No wallet connection, signing or outgoing transfers.

## Run

Use Node.js 22.12+ and pnpm 10.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open http://localhost:4173. For development use `pnpm dev`. The production server runs the built client and read-only API together. Static hosting of dist alone omits the API. HOST and PORT override the local default. The in-memory limit is 24 requests per minute per connecting IP per process. Plan appropriate TLS, proxy and traffic limits before a public launch.

## One-minute walkthrough

1. Click **USDC** under **Live examples** on Mainnet. [This transaction on Solscan](https://solscan.io/tx/3im9Jxrjw58ogmNcmWF45BkdSchg6E7kwaCzk4B2iM9GFBFSCFsaAX1rdCs7oaZQNvm41wrxQrxZRvcHLLu2cQGS) includes multiple transfers. The example recipient received **0.19 USDC**.
2. Open **Verification details**. The source token account owner begins with `CcUUTY`. The network fee payer begins with `AgmLJB`. Copy the fee payer, select **Check sender wallet** and use it as the expected sender. The amount still matches, but Slipcheck flags a **Sender mismatch**. Try the source owner and compare. For your own invoices, get the expected sender independently from the client.
3. Set the expected amount to `0.190001`. Slipcheck reports a shortfall of one millionth of a USDC. Restore the amount and set an invoice date after the displayed block time to flag the old transfer. Export a PDF and scan its QR code.
4. Switch to **Devnet** to use a separate USDC example with no real funds. The form resets. The examples and Devnet receipts stay out of saved payments.
5. For personal use paste a transaction signature or a Solscan or Solana Explorer link. Enter the receiving wallet, asset and amount from the invoice. An optional invoice date means midnight UTC on that day. The invoice reference and expected sender stay in the browser.

The examples contain public transaction identifiers and expected inputs in src/examples.ts. Each run fetches fresh data. There is no simulated success path. Public RPC providers can throttle or prune records, especially on Devnet. For additional test funds [Circle’s faucet](https://faucet.circle.com/) supports Solana Devnet. Test tokens have no monetary value. No funding is needed for the walkthrough.

## How verification works

- The API sends the signature to Solana’s public RPC, plus PublicNode for mainnet. Setting SOLANA_RPC_URL in the server environment replaces the mainnet providers with a single configured endpoint. Never put provider credentials in the client.
- Each reader checks the selected network’s genesis hash, [finalized transaction](https://solana.com/docs/rpc/http/gettransaction) and [signature status](https://solana.com/docs/rpc/http/getsignaturestatuses) with historical search. Both records must have the same slot and successful execution. A missing or unavailable second provider leaves a visible single-source result. Wrong networks, conflicting results and failed or pending transfers do not yield a receipt.
- The browser checks the selected network’s [Circle USDC mint](https://developers.circle.com/stablecoins/usdc-contract-addresses), SPL Token program, token account owners and six decimals, or the mainnet System Program for native SOL. It compares direct transfers with net wallet changes in integer base units. Unsupported routes include recipient-signed transactions, wrapped SOL, inner-only transfers and amounts outside safe integer handling for native balances.
- **Sender check** compares the expected wallet with the source of every positive direct credit to the recipient. For USDC it uses the token account owner before the transfer and requires the same owner afterward. Closed or reassigned source accounts need manual review. For SOL it uses the transfer source. Fee sponsorship and delegated transfers can separate the funding wallet, signer and fee payer. Multiple senders cannot satisfy a single-wallet check. Both readers must agree on the funding wallets and fee payer when both respond. See [Solana token transfers](https://solana.com/developers/docs/tokens/basics/transfer-tokens).
- Receipts summarize the comparison. They are unsigned. A public signature alone does not establish payer identity or invoice intent. The QR code points to the original explorer record. Solscan is used for independent viewing, not as an API data source.
- Local IndexedDB rejects duplicate saved signatures in the same browser origin. Selecting a saved receipt reruns the lookup. Other browsers, ports, cleared storage and unsaved transfers are outside that history. Test receipts are marked on screen and in PDF and text exports, with no path into saved mainnet payments.

## Verification

```sh
pnpm lint
pnpm test
pnpm test:live
pnpm build
```

Unit tests use isolated fixtures and fake IndexedDB. The separate live test reads public records on both networks and checks an exact match and a one-unit shortfall for each. It also tests the actual source and a different fee payer on both USDC examples. No transaction is broadcast.
