# Pack Giveaway

A web app for running a Collector Crypt pack giveaway. Entrants can use a Solana or Base wallet.

- **Anyone can enter.** An entrant pastes their wallet, sees which gacha pulls we found, then connects that wallet and signs a message (free, no transaction) to confirm it's theirs.
- **Wallets with no pulls get one entry.** Every signed-in entrant gets the giveaway's base entries (default 1).
- **Pullers get bonus entries.** A pull is a card arriving in the wallet from Collector Crypt's gacha during the giveaway's window. We look at the card arriving rather than the payment, because packs can be paid with USDC, SOL, other tokens or a credit card, and only the card delivery is always on-chain. If the wallet paid USDC in the same transaction, that price picks a tier (editable per giveaway). Otherwise the pull gets the giveaway's "unpriced pull" bonus. An optional cap limits bonus entries per wallet.
- **Admins run a verifiable weighted draw.** The draw happens once, and its seed and weighted snapshot are stored so anyone can recompute the winners. Prizes are opened and sent by hand; the app only records them, and refuses to mark a prize sent unless the on-chain transfer went to the winner's own wallet.

The app never holds keys and never moves funds or NFTs.

> This started from `BOGO_CLAIM_APP_SPEC.md` (a buy-one-get-one approval flow). We changed it to a weighted giveaway and kept the spec's safety rules: SIWE with smart-wallet support (plus Sign-In with Solana), the wallet always taken from the session, single-use nonces, isolated pull checks, the recipient check on fulfilment, an audit log, and rate limits.

## How it works

| Step | What happens |
| --- | --- |
| Paste wallet | The address format decides the chain. `POST /api/giveaway/check` finds the wallet's transactions in the pull window (Solana: `getSignaturesForAddress`; Base: `eth_getLogs` for card-delivery events naming the wallet), then runs the pull checks on each. A cursor is stored per wallet, so later checks only read new history. |
| Connect and sign | Solana: Sign-In with Solana (the same message shape Phantom and Solflare use), signed through the Wallet Standard and verified as ed25519. Base: Sign-In with Ethereum (EIP-4361), verified with viem's `verifyMessage`, which supports EOAs, EIP-1271 contract wallets and undeployed EIP-6492 smart wallets. The server builds every message. The connected wallet must match the pasted one. |
| Enter | `POST /api/entries` creates the entry for the **session** wallet. The request body accepts only `giveawayId`; any other key is rejected. |
| Missing pull | The entrant can paste the transaction (Solana signature or 0x hash). Only cards the gacha sent to *their* wallet are stored, so nobody can claim or block someone else's pull. |
| Admin | Create giveaways and tiers; open and close entries; rescan, adjust or disqualify entrants (a reason is required and logged); draw; mark prizes sent; record partner deposits; export CSV; view the audit log. |

### Pull checks (`src/server/verification/solana.ts`, `base.ts`)

Each check is recorded separately and shown to admins:

1. The transaction exists and succeeded.
2. A card arrived in this wallet.
3. It came from Collector Crypt's gacha.
4. The pull happened inside the giveaway's pull window.

Cards that fail check 2 or 3 aren't stored. Each card counts once per giveaway (unique on chain, transaction and card). Selling a card back to the gacha later doesn't undo the pull.

**Solana:** every card arriving in the wallet in a transaction is a candidate. A card is a 0-decimal token balance going up by 1, and it must be sent by an address in `SOLANA_GACHA_ADDRESSES` or minted in a transaction the gacha signed. The USDC the wallet paid in the same transaction, split across its cards, decides the tier. The Solana gacha address is still `TODO(collector-crypt)`; see `OPEN_QUESTIONS.md`.

**Base** (confirmed from real pulls, December 2026): a pull is two transactions.

- *Purchase:* the buyer pays USDC to the gacha contract (`BASE_GACHA_ADDRESSES`), which emits a purchase event with the buyer, token, amount and an order ID. No card moves yet.
- *Delivery*, usually under a minute later: Collector Crypt mints the card (`BASE_CARD_CONTRACTS`) to the buyer, and a reveal contract (`BASE_REVEAL_CONTRACTS`) emits an event with `keccak256(orderId)`, the recipient and the token ID.

The order-ID hash links the two. The pull is stored under the purchase transaction, priced from the purchase event, and timed by the purchase block. The buyer and the card's recipient must both be the wallet. Entrants can paste either hash. A purchase whose card hasn't arrived yet is reported as pending and not stored. The scanner looks for deliveries, so a pull appears once its card exists. It reads up to `BASE_REVEAL_WINDOW_MINUTES` past a closed window, to catch packs bought in its last minutes. Base's block time is measured from the chain (it's 200ms today), not assumed.

### Entry math (`src/lib/entries.ts`)

`total = base + min(sum of pull bonuses, cap) + manual adjustment`, never below 0. A pull's bonus is its tier's bonus, or the unpriced bonus if no USDC price was visible or no tier matched. A disqualified entry counts as 0. Tiers are applied at read time, so editing tiers updates everyone's counts until the draw.

### Draw (`src/lib/draw.ts`)

The draw picks without replacement, weighted by entries. Pick *k* uses `keccak256(seed ‖ k) mod remainingWeight` over the snapshot, sorted by wallet. The seed (32 random bytes), the full snapshot and its hash are stored. To check a draw:

```bash
npx tsx scripts/verify-draw.ts <giveawayId>
```

## Setup

Requirements: Node 20+, Postgres 16 (Docker is easiest).

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
docker compose up -d
```

```bash
npx prisma migrate deploy
```

```bash
SEED_DEMO_ENTRIES=1 npm run db:seed
```

```bash
npm run dev
```

Open http://localhost:3000 for entrants and http://localhost:3000/admin for admins. Put your own wallet in `ADMIN_WALLETS` to use the admin pages.

### Environment variables

Validated with Zod at boot (`src/server/env.ts`); the app refuses to start if any are missing or invalid.

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string |
| `SESSION_SECRET` | yes | ≥ 32 chars. `openssl rand -base64 48` |
| `APP_DOMAIN` | yes | Host the app is served on (`localhost:3000`, `giveaway.example.com`). Must match the sign-in message domain; also used for the CSRF origin check. |
| `ENABLED_CHAINS` | no | `solana`, `base` or `solana,base` (default `solana`) |
| `ADMIN_WALLETS` | yes | Comma-separated admin addresses, Solana or EVM |
| `SOLANA_RPC_URL` | with Solana | A provider RPC (Helius, Triton…). The public endpoint rate-limits history lookups. |
| `SOLANA_CLUSTER` | no | `mainnet` (default) or `devnet` |
| `SOLANA_GACHA_ADDRESSES` | with Solana | Comma-separated. **Unverified; confirm against real pulls.** |
| `SOLANA_USDC_MINT` | no | Defaults to mainnet USDC |
| `SOLANA_MAX_SIGNATURES_PER_SCAN` | no | Default 5000. Busier wallets are asked to paste their pull instead. |
| `CHAIN_ID` | no | `8453` Base (default), `84532` Base Sepolia |
| `BASE_RPC_URL` | with Base | An RPC that allows `eth_getLogs`. `mainnet.base.org` doesn't. `base-rpc.publicnode.com` works for recent history but refuses old blocks without a token; use a provider (Alchemy, QuickNode…) in production. |
| `BASE_GACHA_ADDRESSES` | with Base | Gacha contract(s) that take pack payments. `.env.example` has the confirmed mainnet address. |
| `BASE_REVEAL_CONTRACTS` | with Base | Contract(s) that emit the card-delivery event. `.env.example` has the confirmed mainnet address. |
| `BASE_CARD_CONTRACTS` | no | If set, only cards from these NFT contracts count. `.env.example` has Collector Crypt's. |
| `BASE_REVEAL_WINDOW_MINUTES` | no | Longest gap between a purchase and its card arriving (default 60) |
| `USDC_CONTRACT_ADDRESS` | no | Defaults to Base mainnet USDC |
| `LOG_SCAN_CHUNK_BLOCKS` | no | Max block range per `eth_getLogs` (default 50000, about 2.8 hours of Base). Lower it if your RPC rejects the range. |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | no | Needed for WalletConnect wallets (https://cloud.reown.com) |

The pull window, entry close time, tiers, base entries, unpriced-pull bonus, bonus cap and number of winners are set per giveaway in the admin UI, not in env.

### Trying it on a test network

Solana: set `SOLANA_CLUSTER=devnet`, a devnet RPC, and `SOLANA_GACHA_ADDRESSES` to a wallet you control. Send an NFT (0-decimal token) from it to a test wallet, create and open a giveaway whose window covers it, then paste the test wallet on the home page.

Base: there's no Collector Crypt gacha on Base Sepolia, and a Base pull needs its purchase and delivery events. To try Base end to end, use mainnet settings from `.env.example`, with a giveaway window covering a wallet's recent pulls. The test suite builds pulls in the same shape (`tests/fixtures/base-chain.ts`).

## Tests

The tests use a real Postgres database (`TEST_DATABASE_URL`, default `postgresql://postgres:postgres@localhost:5432/bogo_test`; Docker Compose creates it). Migrations are applied automatically, and tables are truncated between tests.

```bash
npm test
```

Coverage includes:
- Sign-In with Solana: valid ed25519 signature, wrong key, tampered message, wrong domain, cluster or URI, expired, reused and foreign nonces.
- SIWE: valid sign-in, wrong domain, wrong chain, expired nonce, reused nonce, a nonce issued to another address, a signature from a different address, and smart-wallet signatures (mocked EIP-1271).
- Every pull check on both chains, with passing and failing fixtures (marketplace buys, someone else's pull, failed and late transactions, multi-card pulls), and both scanners including cursors and busy wallets. The Solana fixtures are synthetic and should be swapped for real pull transactions once we have them. The Base fixtures follow the shape of real mainnet pulls (purchase, then a separate delivery), including a card sold back to the gacha.
- Request bodies that name a wallet are rejected.
- A duplicate pull, or someone else's, is counted once or not at all; a transaction from the other chain is refused.
- Tier, cap and adjustment math.
- Draw determinism, fairness and the one-time draw.
- Fulfilment to the wrong recipient, or on the wrong chain, is refused (Solana and Base).
- Every admin endpoint returns 401 or 403 to non-admins. A test also fails if a new admin route is added without being listed there.

## Deploying (Vercel + Supabase)

1. Create a Supabase project. Use the **pooled** connection string (port 6543, append `?pgbouncer=true&connection_limit=1`) as `DATABASE_URL` in Vercel.
2. Run migrations once from your machine with the **direct** connection string:
   ```bash
   DATABASE_URL="postgresql://…:5432/postgres" npx prisma migrate deploy
   ```
   The `enable_rls` migration turns on row-level security with no policies, so Supabase's public Data API (anon key) can't read or write these tables. The app connects as the table owner and is unaffected. Don't add RLS policies unless you mean to expose a table.
3. Set the other env vars in Vercel (`APP_DOMAIN` = your production host) and deploy. `npm run build` runs `prisma generate`.
4. The Supabase table editor works well for looking at data. Make changes through the admin UI so they're validated and audit-logged.

## Security notes

- An entry's wallet always comes from the verified session. There is no destination-address field anywhere, and winners' wallets are shown as read-only text.
- Nonces are 128-bit, single-use, bound to an address, and expire after 10 minutes. A bad signature doesn't burn the real user's nonce.
- Cookies are `httpOnly`, `secure` (except on localhost) and `sameSite=strict`. Every POST, PATCH and PUT also needs a same-origin `Origin` header.
- Admin checks happen server-side on every admin route.
- Rate limits are stored in Postgres, so they hold across serverless instances. They cover the nonce, verify, wallet-check and entry endpoints, per IP and per address.
- The CSV export guards against spreadsheet formula injection.
- No private keys; the app never signs transactions.
