# TalosTrader

A local paper-trading workspace built with React, TypeScript and ASP.NET Core.
Explore a synthetic market, practice whole-share trades, and track your portfolio
without credentials or a brokerage connection.

**All prices, accounts and trades are simulated.** Quotes are fixed fixtures,
not delayed or live market data. Refresh reloads your saved portfolio; it does not
fetch new prices. See [RECONSTRUCTION.md](RECONSTRUCTION.md) for the provenance of
the repository's historical author dates.

## Run locally

Install the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
and [Node.js](https://nodejs.org/) 22.12 or newer (Node 24 is used in CI).

From the repository root, start the API in one terminal:

```sh
dotnet run --project TalosTrader.Server
```

Start the client in a second terminal:

```sh
cd talostrader.client
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. The development server proxies `/api` to the
local API on port 5151. No certificate export, environment file or API key is
required. Use the exact loopback addresses above for the development setup.

## What you can do

- Inspect portfolio equity, available cash, holdings and profit/loss.
- Explore fixed synthetic price history and choose watchlist symbols.
- Review and place simulated buys and sells with whole-share quantities.
- Inspect and export trade history as CSV.
- Reset the practice account after confirming the action.

Orders execute immediately at the displayed fixture price. The engine rejects
overspending, short selling, unknown symbols and invalid quantities. Monetary
accounting uses decimal arithmetic. Retrying the same order ID does not fill it
twice. Reset starts a new practice session, so requests from an older tab cannot
silently place orders in the new account. There are no fees, slippage, market hours,
limit orders or real execution.

State is saved locally under the server's ignored `App_Data` directory. This is
a single-user, single-process application: all tabs share the same practice
account. Do not expose it to the internet or run multiple server processes against
one data file. It has no multi-user authentication.

## Verify

```sh
dotnet test TalosTrader.Tests
cd talostrader.client
npm ci
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

Browser tests launch their own API and Vite processes on dedicated ports and use
a temporary portfolio file, leaving the practice account untouched.

From the repository root, inspect tracked source and history for common secret
and personal-information patterns:

```sh
python scripts/audit-repository.py
python -B -m unittest discover -s scripts -p test_audit_repository.py
```

Pattern scanning is a useful guard, not a guarantee that every possible secret
will be detected. Review your diff before committing any real configuration.

The default audit covers every local branch and remote-tracking ref. Use
`python scripts/audit-repository.py --ref HEAD` to audit the current commit and
its ancestors instead. CI uses the submitted commit so unrelated legacy branches
do not contaminate the result; this does not certify those other branches.

## Publish a local build

```sh
cd talostrader.client
npm ci
npm run build
cd ..
dotnet publish TalosTrader.Server -c Release -o artifacts/publish
cd artifacts/publish
dotnet TalosTrader.Server.dll
```

The published server serves the client and API together. This packaging is for a
local installation; it is not an authenticated public trading service.

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Local service health |
| `GET /api/dashboard` | Session ID, account totals, quotes, holdings, fills and watchlist |
| `POST /api/orders` | Fill `{sessionId, clientOrderId, symbol, side, quantity}` |
| `PUT /api/watchlist` | Save `{sessionId, symbols}` |
| `POST /api/reset` | Reset the current `{sessionId}` and return a new dashboard |

Send `Content-Type: application/json` for all writes. Order IDs are caller-created
UUIDs: reuse the same ID and payload after an uncertain response. Validation errors
use HTTP 400; a stale practice session uses HTTP 409. API errors use Problem Details
JSON. Missing API routes return JSON 404s instead of the client HTML.

Override the storage folder with `PaperTrading__DataDirectory`. To recover from a
damaged data file, stop the server, preserve `paper-portfolio.json` elsewhere, and
restore a valid backup or move the damaged file aside before restarting. The app
rejects malformed data instead of overwriting it. Back up the JSON while the app
is stopped; only one server may use a data directory at a time.

Order recovery uses your tab's session storage to retain the original order ID
across reloads when a response is lost. Enable session storage before trading.
If an order's result is uncertain, use **Retry same order**; closing the tab or
clearing browser storage removes that recovery record, so check trade history
before placing a replacement.

After publishing to `artifacts/publish`, run `npm run test:production` from
`talostrader.client` to check the packaged app with its production security
headers, static assets, order flow and responsive layout.

## Structure

| Path | Purpose |
| --- | --- |
| `TalosTrader.Server` | HTTP API, synthetic fixtures and persisted trading ledger |
| `talostrader.client` | Responsive practice workspace and browser tests |
| `TalosTrader.Tests` | Accounting, validation and persistence tests |
| `scripts` | Repository hygiene tooling |

Original brokerage account passthrough and disabled TLS validation have been
removed. The application makes no external market-data or brokerage requests.
