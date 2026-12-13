# Slipcheck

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

1. Start in **Devnet**. Click **Try test USDC** to load a public transfer with Circle’s Solana Devnet mint. Open the verification details and follow the QR code to Solscan.
2. Change the expected amount from 0.001 to 0.001001 and check again. The displayed shortfall is 0.000001 USDC. Restore the amount and set an invoice date after the displayed block time. Slipcheck flags the old transfer.
3. Switch to **Mainnet**. The form resets. Check either public example. Compare the slot, recipient, source count and credited amount with the explorer. Export the PDF.
4. For a personal payment check, enter a public signature or matching Solscan or Solana Explorer URL, the wallet that should receive the funds, asset and amount from the invoice. An invoice reference stays local. An optional date means midnight UTC on that day. Only matching mainnet payments outside the example set can be saved.

The examples contain public transaction identifiers and expected inputs in src/examples.ts. Each run fetches fresh data. There is no simulated success path. Public RPC providers can throttle or prune records, especially on Devnet. For additional test funds [Circle’s faucet](https://faucet.circle.com/) supports Solana Devnet. Test tokens have no monetary value. No funding is needed for the walkthrough.

## How verification works

- The API sends the signature to Solana’s public RPC, plus PublicNode for mainnet. Setting SOLANA_RPC_URL in the server environment replaces the mainnet providers with a single configured endpoint. Never put provider credentials in the client.
- Each reader checks the selected network’s genesis hash, [finalized transaction](https://solana.com/docs/rpc/http/gettransaction) and [signature status](https://solana.com/docs/rpc/http/getsignaturestatuses) with historical search. Both records must have the same slot and successful execution. A missing or unavailable second provider leaves a visible single-source result. Wrong networks, conflicting results and failed or pending transfers do not yield a receipt.
- The browser checks the selected network’s [Circle USDC mint](https://developers.circle.com/stablecoins/usdc-contract-addresses), SPL Token program, token account owners and six decimals, or the mainnet System Program for native SOL. It compares direct transfers with net wallet changes in integer base units. Unsupported routes include recipient-signed transactions, wrapped SOL, inner-only transfers and amounts outside safe integer handling for native balances.
- Receipts summarize the comparison. They are unsigned. A public signature alone does not establish payer identity or invoice intent. The QR code points to the original explorer record. Solscan is used for independent viewing, not as an API data source.
- Local IndexedDB rejects duplicate saved signatures in the same browser origin. Selecting a saved receipt reruns the lookup. Other browsers, ports, cleared storage and unsaved transfers are outside that history. Test receipts are marked on screen and in PDF and text exports, with no path into saved mainnet payments.

## Verification

```sh
pnpm lint
pnpm test
pnpm test:live
pnpm build
```

Unit tests use isolated fixtures and fake IndexedDB. The separate live test reads public records on both networks and checks an exact match and a one-unit shortfall for each. No transaction is broadcast.
