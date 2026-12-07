# LongTail Scout

**Find the Solana tokens everyone else scrolls past.**

LongTail Scout is a consumer web app for discovering the *long tail* of the Solana
ecosystem — the small-cap tokens that sink below the front page of every tracker.
It flips the usual list upside down: instead of the same fifty giants, you start at
the bottom, with live prices, 24h/7d changes, 7-day sparklines and market-cap
slices — plus a personal watchlist that only your own Solana wallet can unlock.

Built for the **Superteam Earn "Long Tail" hackathon (CoinGecko × Superteam)**,
Consumer Apps track. The project was designed and built inside the event build
window (1–15 December 2026).

## What it does

- **The Long-Tail Board** — Solana-ecosystem tokens with a reported market cap
  under $250M, sorted smallest-first (or by gainers, losers, volume). Filter by
  market-cap slice, search any token, tap a row for a detail view with a big
  7-day chart, key stats and a CoinGecko link.
- **Trending searches** — the coins people are looking up on CoinGecko right now.
- **Wallet-signed watchlist** — connect a Solana wallet (Phantom or any wallet
  injecting `window.solana`) and sign one human-readable message. The signature
  is the key: the watchlist unlocks only for the wallet owner, is stored locally
  in the browser, and re-seals when the tab closes.
- **Live onchain panel** — once unlocked, the app reads the connected wallet's
  real SOL balance and SPL / Token-2022 token accounts straight from Solana
  mainnet and lists them next to the watchlist.

## Screenshots

![The long-tail board — live CoinGecko data, smallest market cap first](docs/screenshots/01-board.png)

*The board on load: 200+ Solana-ecosystem tokens under a $250M reported market cap,
sorted smallest-first, with live prices, 24h/7d changes and 7-day sparklines —
plus the trending-searches strip above it.*

![Token detail view](docs/screenshots/02-token-detail.png)

*Tap any row for the detail view: a big 7-day chart, market cap, 24h volume and
change, a one-tap watchlist add, and a link back to the token on CoinGecko.*

![The sealed watchlist](docs/screenshots/03-watchlist.png)

*The watchlist stays sealed until its owner connects a Solana wallet and signs
one message — no transaction, no fees. Once unlocked it sits next to the wallet's
live onchain panel (SOL balance and token accounts read from mainnet).*

## How CoinGecko is used

CoinGecko's API is the app's data core. All calls are client-side, against the
free public API (no key required):

| Endpoint | Used for |
| --- | --- |
| `GET /coins/markets?category=solana-ecosystem` | The board: price, 24h/7d change, market cap, volume, 7-day sparkline for 250 ecosystem tokens per load |
| `GET /search/trending` | Trending searches strip |
| `GET /search?query=…` | Token search beyond the board |
| `GET /coins/{id}?…&sparkline=true` | Detail view for tokens not on the board |

Responses are cached briefly (in memory + `localStorage`) to respect the free
tier's shared rate limits, and rate-limit/server failures surface as a friendly
retry notice — the app never substitutes fake data.

**Optional API key:** copy `.env.example` to `.env` and set
`VITE_COINGECKO_API_KEY` (and `VITE_COINGECKO_KEY_TYPE=demo` or `pro`). The key
is sent as the `x-cg-demo-api-key` / `x-cg-pro-api-key` header. No key is
committed to this repository.

## How Solana is used

Deliberately SDK-free — plain `window.solana` + JSON-RPC over `fetch`:

- **Connect** — `provider.connect()` via the injected wallet provider.
- **Sign** — `provider.signMessage()` over a readable unlock message
  ("Signing this message proves this wallet is yours. It does not move any
  funds…"). This is the watchlist's ownership proof. No transaction is ever
  built, signed or sent, and the app never asks for a private key or seed phrase.
- **Read** — JSON-RPC calls to `https://api.mainnet-beta.solana.com`:
  `getBalance` (SOL balance) and `getTokenAccountsByOwner` with
  `encoding: jsonParsed` for both the SPL Token program and Token-2022.

## Run it / build it

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check + static export into dist/
npm run preview  # preview the production build
```

The build is a fully static site (`dist/`), suitable for GitHub Pages:

```bash
VITE_BASE=/<your-repo-name>/ npm run build
```

then publish the contents of `dist/` (for a user/organization page, build with
the default `./` base instead).

## Design notes

Dark, slate-tinted interface with a single clash accent reserved for the primary
action; a serif display face used for the headline only; one restrained motion
moment on load; skeleton screens while data loads; designed empty states for
empty filter results and an empty watchlist; `prefers-reduced-motion` respected
throughout.

## Disclaimer

Market data by CoinGecko. Nothing in this app is financial advice.
