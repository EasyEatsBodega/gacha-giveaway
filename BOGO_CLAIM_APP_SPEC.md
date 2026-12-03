# Build: BOGO Pack Claim App

Build a small web app for a "buy one, get one" promotion on Collector Crypt tokenized card packs.

**How the promo works:** a hand-picked set of users each buy a pack. Each one then proves in this app that they own the wallet that bought it. An admin reviews and approves the claim, then **manually** opens a free pack from our treasury wallet and sends the revealed card to that user's wallet. The app never moves funds or NFTs. It handles identity, eligibility, the approval queue and record-keeping.

The partner pre-funds us in USDC on Base. We track spending against that deposit.

The most important requirement: **the card is only ever sent to the wallet address that signed in.** Nothing in the app may allow a different destination address to be entered or changed.

---

## Stack

- Next.js (App Router) and TypeScript
- Postgres with Prisma (SQLite is fine for local development)
- wagmi + viem + RainbowKit for wallet connection
- `siwe` package for Sign-In with Ethereum (EIP-4361) messages
- **Signature verification must use viem's `publicClient.verifyMessage`** (or `verifySiweMessage`), which supports smart-contract wallets (EIP-1271) and not-yet-deployed smart wallets (EIP-6492). Coinbase Smart Wallet users must be able to sign in. Do not use plain `ecrecover`.
- iron-session (or similar) with httpOnly, secure, sameSite=strict cookies
- Zod for input validation
- Vitest for tests

Target chain: **Base mainnet (chain id 8453)**, with Base Sepolia for development. Keep all chain-specific code behind an interface (see "Purchase verification") so Solana support could be added later without rewriting the app.

---

## Configuration (env vars)

```
DATABASE_URL=
SESSION_SECRET=
APP_DOMAIN=                       # e.g. bogo.example.com; must match the SIWE message domain
CHAIN_ID=8453
BASE_RPC_URL=
GACHA_CONTRACT_ADDRESSES=         # comma-separated; TODO: confirm with Collector Crypt
USDC_CONTRACT_ADDRESS=            # USDC on Base
CAMPAIGN_START=                   # ISO timestamp
CAMPAIGN_END=                     # ISO timestamp
MAX_CLAIMS_PER_WALLET=1
ADMIN_WALLETS=                    # comma-separated addresses allowed into /admin
```

Validate all env vars at startup with Zod and fail fast if any are missing.

---

## Data model (Prisma)

- **AllowlistEntry**: `address` (unique, lowercase/checksummed consistently), `note` (why they were selected), `addedBy`, `createdAt`, `active` boolean.
- **Nonce**: `value` (unique), `address`, `issuedAt`, `expiresAt`, `usedAt` (nullable). Single use.
- **Claim**:
  - `id`
  - `walletAddress`: the signer. Set once from the verified session and **never editable**.
  - `purchaseTxHash` (**unique constraint**: a purchase can only be claimed once)
  - `purchaseAmountUsdc`, `purchaseTimestamp`
  - `status`: `PENDING_VERIFICATION | READY_FOR_REVIEW | APPROVED | FULFILLED | REJECTED`
  - `verificationResult` (JSON: every check with pass/fail and the reason)
  - `reviewedBy`, `reviewedAt`, `rejectionReason`
  - `ripTxHash`, `transferTxHash`, `cardId` / token ID, `ripCostUsdc`, `fulfilledBy`, `fulfilledAt`
  - `createdAt`, `updatedAt`
- **Deposit**: partner funding records (`amountUsdc`, `txHash`, `receivedAt`, `note`).
- **AuditLog**: `actor` (address), `action`, `claimId` (nullable), `details` JSON, `createdAt`. Log every state change and admin action.

The remaining budget is calculated as the sum of deposits minus `ripCostUsdc` on fulfilled claims minus the expected cost of approved but unfulfilled claims.

---

## Authentication (SIWE)

1. `GET /api/auth/nonce?address=0x...` creates a random nonce (at least 128 bits, cryptographically secure) that expires in 10 minutes, stores it, and returns it.
2. The client builds an EIP-4361 message with `domain=APP_DOMAIN`, `uri`, `chainId`, `address`, `nonce`, `issuedAt` and `expirationTime`. The user signs it in their wallet.
3. `POST /api/auth/verify` with `{ message, signature }`. The server:
   - parses the message
   - checks that the domain equals `APP_DOMAIN` and the chain ID equals `CHAIN_ID`
   - checks that the nonce exists, belongs to that address, has not expired and has not been used, then marks it used
   - verifies the signature with viem (smart wallets supported)
   - creates a session holding the address
4. `POST /api/auth/logout`

Rate-limit the nonce and verify endpoints per IP and per address.

---

## User flow

1. **Landing / connect:** the user connects a wallet and signs in.
2. **Allowlist gate:** if the address isn't an active allowlist entry, show "This wallet isn't eligible for this promotion." Don't reveal anything else.
3. **Claim form:** the user enters their qualifying purchase transaction hash, or picks one from qualifying transactions the app finds for their address in the campaign window (nice-to-have). **There is no destination address field.** The page shows: "Your card will be sent to `0xABC…` (the wallet you signed in with)."
4. **Submission:** the server creates the claim with `walletAddress = session.address` and runs purchase verification.
5. **Status page:** the user sees their claims with status and, once fulfilled, links to the rip and transfer transactions on BaseScan.
---

## Purchase verification

Define an interface so another chain can be added later:

```ts
interface PurchaseVerifier {
  verify(input: { txHash: string; claimant: string }): Promise<VerificationResult>;
}
```

Implement `BasePurchaseVerifier` using viem. It fetches the transaction and receipt and records each of these checks separately in `verificationResult`:

1. The transaction exists and succeeded (`status === 'success'`).
2. **`tx.from` equals the claimant address** (the claimant signed and paid for the purchase).
3. **It is a pack purchase:** the transaction called the pack-purchase function on one of `GACHA_CONTRACT_ADDRESSES`. Any pack type or price counts.
4. The block timestamp is between `CAMPAIGN_START` and `CAMPAIGN_END`.
5. The transaction hash hasn't already been claimed (also enforced by the unique constraint in the database).
6. The wallet is under `MAX_CLAIMS_PER_WALLET`.

Record the USDC amount paid (from USDC `Transfer` logs out of the claimant's address) on the claim for reporting only. It is not an eligibility check.

If every automatic check passes, the claim goes to `READY_FOR_REVIEW`. If any fails, it stays `PENDING_VERIFICATION` with the reasons shown to the admin, who can still reject it or override with a written reason (which is logged).

**Important:** the exact Collector Crypt contract addresses and event structure on Base are not yet confirmed. Write the verifier so each check is isolated and easy to change. Add a clear `TODO` where contract-specific decoding happens, and write tests against fixture data that can be replaced with real transactions once we have them. Do not invent contract addresses.

---

## Admin (`/admin`)

Accessible only to sessions whose address is in `ADMIN_WALLETS` (same SIWE sign-in).

- **Allowlist management:** add or deactivate addresses with a note, plus bulk paste or CSV import.
- **Claims queue:** filter by status, oldest first. Each claim shows the signer address (read-only, with a copy button), every verification check with pass/fail and the reason, and BaseScan links.
- **Actions:**
  - **Approve** (only from `READY_FOR_REVIEW`, or with a written override reason). Blocked if it would exceed the remaining budget.
  - **Reject** with a reason.
  - **Mark fulfilled:** the admin enters `ripTxHash`, `transferTxHash` and `ripCostUsdc`. Server-side, check that `transferTxHash` succeeded and that the NFT was transferred **to `claim.walletAddress`**. Refuse to mark it fulfilled if the recipient doesn't match. This catches mistakes when sending by hand.
- **Budget panel:** total deposited, spent, committed and remaining. Form to record partner deposits.
- **Export:** a CSV of all claims with every transaction hash and amount, for reconciling with the partner.
- **Audit log** view.

The admin screen must show the destination address only as display text, never as an editable input.

---

## Security requirements

- The claim's wallet address always comes from the verified session, never from the request body. Reject any request body that includes it.
- Nonces are single-use and expire after 10 minutes.
- Every mutating admin endpoint checks the admin session server-side; hiding things in the UI is not enough.
- CSRF protection on POST routes (sameSite=strict cookies plus an origin check).
- Normalize all addresses consistently (checksummed via viem `getAddress`) before comparing or storing.
- No private keys anywhere in this app. It never signs transactions.
- Rate limiting on the auth and claim endpoints.

---

## Tests (Vitest)

- SIWE: valid signature, wrong domain, wrong chain, expired nonce, reused nonce, signature from a different address, smart-wallet signature (mock EIP-1271).
- A claim request that includes a different wallet address is rejected or ignored.
- A duplicate `purchaseTxHash` is rejected.
- Each purchase verification check, with passing and failing fixtures.
- Marking a claim fulfilled with a transfer to the wrong recipient is refused.
- Approval is blocked when the budget would be exceeded.
- Non-admins get 403 on every admin endpoint.

---

## Deliverables

- A working app with `README.md` covering setup, env vars, how to run locally against Base Sepolia, and how to deploy (Vercel + a hosted Postgres such as Neon or Supabase is fine).
- Seed script with a test allowlist entry and admin wallet.
- A short `OPEN_QUESTIONS.md` listing anything that needs confirmation from Collector Crypt (contract addresses, event formats, whether pack opening and card delivery happen on Base or only on Solana, and whether embedded or email-login wallets can sign external messages).

Build it step by step: schema and auth first, then the claim flow, then verification, then admin. Run the tests at each step.
