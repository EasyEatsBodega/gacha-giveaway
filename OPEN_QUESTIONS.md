# Open questions

## Needed before going live

1. **Real pull transactions.** Send a few transaction signatures/hashes of real gacha pulls: at least one paid in USDC, one paid by credit card, and (if Base pulls exist) one on Base. They will confirm:
   - **The gacha address.** `SOLANA_GACHA_ADDRESSES` is pre-filled with `GachazZscHZ5bn3vnq1yEC4zpYdhAYJBzuKJwSJksc9z`, which is **unverified**. We need to see which address the card leaves from (or which signer mints it).
   - **Card shape.** We treat any 0-decimal token arriving with a balance change of +1 as a card. Compressed NFTs (cNFTs) don't show up in token balances at all; if any Collector Crypt cards are compressed, the Solana verifier needs a Bubblegum path.
   - **The tier rule.** Tiers are picked from the USDC the wallet paid in the same transaction. If USDC is paid in a separate transaction (e.g. a deposit first, then the pull), every pull reads as "unpriced".
2. **Base.** Does the Collector Crypt gacha run on Base at all? If not, set `ENABLED_CHAINS=solana` and Base drops out of the UI and sign-in.
3. **Partner gachas.** Do pulls through partner front-ends (Jupiter, Rarible, etc.) count? If they send cards from a different vault, add that address to `SOLANA_GACHA_ADDRESSES`. If they shouldn't count, leave it out.
4. **Embedded and email-login wallets.** Can Collector Crypt's embedded wallets sign an arbitrary message for an external site (`solana:signMessage` / `personal_sign`)? If not, those users can't prove ownership here; admins can still add them with a manual adjustment.

## Known limits

5. **Wallet scanning on Solana.** We page through `getSignaturesForAddress` for the wallet back to the window start (up to `SOLANA_MAX_SIGNATURES_PER_SCAN`). That relies on the wallet's address appearing in the pull transaction's accounts, which holds for normal and pNFT transfers. Very busy wallets get a message asking them to paste the pull's signature instead.
6. **Smart wallets on Base.** With ERC-4337 smart wallets the card goes to the smart-wallet address, so detection works, but USDC may be paid by a paymaster, making the pull "unpriced".
7. **Card-paid pulls.** No price is on-chain, so they all get the same `unpricedBonusEntries`. If tiers matter for card buyers too, we'd need Collector Crypt's own purchase data.

## For us

8. **Multiple pulls.** Bonuses add up across every pull (with an optional per-wallet cap). Is that the intent, or should only the best tier count?
9. **Sybil resistance.** Free entries can be farmed with fresh wallets. Options: require some on-chain history for the free entry, collect an X/email handle, or set `baseEntries = 0` and only reward pullers.
10. **Prize per winner.** One pack per winner is assumed. If prizes differ by position, add a prize description to `Winner`.
11. **Public verifiability.** The draw seed is random and stored, and the draw can only run once, but entrants have to trust us that it wasn't re-rolled before we stored it. For public provability we could commit to the snapshot hash before the draw and derive the seed from a future block hash.
12. **Data retention and privacy.** Wallet addresses are public. Confirm whether we need a privacy notice for storing entrants' addresses and IP-based rate-limit keys.
