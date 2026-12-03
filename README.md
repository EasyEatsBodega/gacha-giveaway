# Pack Giveaway

A web app for running a Collector Crypt pack giveaway on Base.

- **Anyone can enter.** An entrant pastes their wallet, sees which pack purchases we found, then connects that wallet and signs a message (free, no transaction) to confirm it's theirs.
- **Non-buyers get one entry.** Every signed-in entrant gets the giveaway's base entries (default 1).
- **Buyers get bonus entries by pack tier.** Each qualifying pack purchase in the purchase window adds bonus entries based on its tier. Tiers are matched on the USDC paid and are editable per giveaway. An optional cap limits bonus entries per wallet.
- **Admins run a verifiable weighted draw.** The draw happens once, and its seed and weighted snapshot are stored so anyone can recompute the winners. Prizes are opened and sent by hand; the app only records them, and refuses to mark a prize sent unless the on-chain transfer went to the winner's own wallet.

The app never holds keys and never moves funds or NFTs.

> This started from `BOGO_CLAIM_APP_SPEC.md` (a buy-one-get-one approval flow). We changed it to a weighted giveaway and kept the spec's safety rules: SIWE with smart-wallet support, the wallet always taken from the session, single-use nonces, isolated purchase checks, the recipient check on fulfilment, an audit log, and rate limits.

## How it works

| Step | What happens |
| --- | --- |
| Paste wallet | `POST /api/giveaway/check` scans the wallet's USDC transfers in the purchase window, keeps transactions that hit a gacha contract, and runs the purchase checks. The result is cached per wallet, so later checks only scan new blocks. |
| Connect and sign | Sign-In with Ethereum (EIP-4361). The server builds the message, then verifies the signature with viem's `verifyMessage`, which supports EOAs, EIP-1271 contract wallets and undeployed EIP-6492 smart wallets (Coinbase Smart Wallet). The connected wallet must match the pasted one. |
| Enter | `POST /api/entries` creates the entry for the **session** wallet. The request body accepts only `giveawayId`; any other key is rejected. |
| Missing purchase | The entrant can paste a tx hash. It is only stored if their wallet sent it, so nobody can claim or block someone else's purchase. |
| Admin | Create giveaways and tiers; open and close entries; rescan, adjust or disqualify entrants (a reason is required and logged); draw; mark prizes sent; record partner deposits; export CSV; view the audit log. |

### Purchase checks (`src/server/verification/base.ts`)

Each check is recorded separately and shown to admins:

1. The transaction exists and succeeded.
2. `tx.from` is the entrant's wallet.
3. It's a pack purchase: `tx.to` is in `GACHA_CONTRACT_ADDRESSES` and the function selector is in `GACHA_PURCHASE_SELECTORS`. If no selectors are set, only the contract is checked, and the check's reason says so.
4. The block timestamp is inside the giveaway's purchase window.

Each transaction counts once per giveaway (a database unique constraint). The USDC paid by the entrant in that transaction decides the tier. Contract-specific decoding is marked `TODO(collector-crypt)`; see `OPEN_QUESTIONS.md`.

### Entry math (`src/lib/entries.ts`)

`total = base + min(sum of tier bonuses for qualifying purchases, cap) + manual adjustment`, never below 0. A disqualified entry counts as 0. Tiers are applied at read time, so editing tiers updates everyone's counts until the draw.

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
| `APP_DOMAIN` | yes | Host the app is served on (`localhost:3000`, `giveaway.example.com`). Must match the SIWE domain; also used for the CSRF origin check. |
| `CHAIN_ID` | yes | `8453` Base, `84532` Base Sepolia |
| `BASE_RPC_URL` | yes | An RPC that allows `eth_getLogs` (Alchemy, QuickNode, etc.; the public endpoint is heavily rate-limited) |
| `GACHA_CONTRACT_ADDRESSES` | yes | Comma-separated. **Confirm with Collector Crypt.** |
| `USDC_CONTRACT_ADDRESS` | yes | Base: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, Sepolia: `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| `ADMIN_WALLETS` | yes | Comma-separated admin addresses |
| `GACHA_PURCHASE_SELECTORS` | no | 4-byte selectors of the purchase function(s) |
| `CARD_NFT_CONTRACT_ADDRESSES` | no | If set, fulfilment only accepts NFT transfers from these contracts |
| `LOG_SCAN_CHUNK_BLOCKS` | no | Max block range per `eth_getLogs` (default 10000). Lower it if your RPC rejects the range. |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | no | Needed for WalletConnect wallets (https://cloud.reown.com) |

The purchase window, entry close time, tiers, base entries, bonus cap and number of winners are set per giveaway in the admin UI, not in env.

### Running against Base Sepolia

Set `CHAIN_ID=84532`, `BASE_RPC_URL` to a Sepolia RPC, `USDC_CONTRACT_ADDRESS` to Sepolia USDC, and `GACHA_CONTRACT_ADDRESSES` to a test contract you control. Make a USDC-paying call to it from a test wallet, create and open a giveaway whose window covers it, then paste that wallet on the home page.

## Tests

The tests use a real Postgres database (`TEST_DATABASE_URL`, default `postgresql://postgres:postgres@localhost:5432/bogo_test`; Docker Compose creates it). Migrations are applied automatically, and tables are truncated between tests.

```bash
npm test
```

Coverage includes:
- SIWE: valid sign-in, wrong domain, wrong chain, expired nonce, reused nonce, a nonce issued to another address, a signature from a different address, and smart-wallet signatures (mocked EIP-1271).
- Every purchase check, with passing and failing fixtures. The fixtures are synthetic (`tests/fixtures/base-chain.ts`) and should be swapped for real transactions once Collector Crypt confirms its contracts.
- Request bodies that name a wallet are rejected.
- A duplicate or someone else's purchase is counted once or not at all.
- Tier, cap and adjustment math.
- Draw determinism, fairness and the one-time draw.
- Fulfilment to the wrong recipient is refused.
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
