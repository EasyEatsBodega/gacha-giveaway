# Open questions

## Answered

- **Does the gacha run on Base?** Yes. Confirmed from six real pulls on Base mainnet (December 4, 2026). A Base pull is a purchase transaction (USDC to the gacha contract `0xcaf560ff1df73ab51fdb5eedb834581cbc82611f`, with an order ID), then a separate delivery about a minute later. In the delivery, the card is minted on `0x1ffd5353ae2f29758b811fa9f9146c1f59e6e9e7`, and `0x934edb099ff7d5b861dd65b64dc735ac986c0956` emits an event keyed by `keccak256(orderId)`. Deliveries are sent through the ERC-4337 EntryPoint from Collector Crypt's smart account `0x9794b4215a437d4468b7d1a1b4da1d3cf607feec`. A buyback is a third, separate transaction: the card goes back to the gacha and is burned, and the gacha pays USDC.
- **Do sold-back cards count?** Yes. The pull counts from the purchase, whatever happens to the card later.
- **Entry rules for this giveaway:** 1 entry for everyone. Each rip adds 2 ($25 pack), 5 ($50 pack) or 10 ($100 pack), and bonuses add up across rips. Only those pack prices count. Set the tiers in the admin UI, and set the unpriced bonus to 0 (the seed does both).

## Needed before going live

1. **Real Solana pull transactions.** Send a few Solana pull signatures: at least one paid in USDC and one paid by credit card. They will confirm:
   - **The gacha address.** `SOLANA_GACHA_ADDRESSES` is pre-filled with `GachazZscHZ5bn3vnq1yEC4zpYdhAYJBzuKJwSJksc9z`, which is **unverified**. We need to see which address the card leaves from (or which signer mints it).
   - **Card shape.** We treat any 0-decimal token arriving with a balance change of +1 as a card. Compressed NFTs (cNFTs) don't show up in token balances at all; if any Collector Crypt cards are compressed, the Solana verifier needs a Bubblegum path.
   - **The tier rule.** Tiers are picked from the USDC the wallet paid in the same transaction. If USDC is paid in a separate transaction (e.g. a deposit first, then the pull), every pull reads as "unpriced".
2. **Base event names.** The purchase and card-delivery events are matched by their topic hashes (`TOPIC_PURCHASE`, `TOPIC_CARD_REVEALED` in `src/server/verification/base.ts`), because the contracts aren't verified publicly. If Collector Crypt upgrades or redeploys these contracts, update the addresses and topics. Worth asking them whether the addresses are stable.
3. **Other pack prices on Base.** Tiers use "at least this price", so a pack above $100 would get the $100 tier's 10 entries. If larger packs exist and shouldn't count, tiers need an exact-price option.
4. **Partner gachas.** Do pulls through partner front-ends (Jupiter, Rarible, etc.) count? If they send cards from a different vault, add that address to `SOLANA_GACHA_ADDRESSES`. If they shouldn't count, leave it out.
5. **Embedded and email-login wallets.** Can Collector Crypt's embedded wallets sign an arbitrary message for an external site (`solana:signMessage` / `personal_sign`)? If not, those users can't prove ownership here; admins can still add them with a manual adjustment.

## Known limits

6. **Wallet scanning on Solana.** We page through `getSignaturesForAddress` for the wallet back to the window start (up to `SOLANA_MAX_SIGNATURES_PER_SCAN`). That relies on the wallet's address appearing in the pull transaction's accounts, which holds for normal and pNFT transfers. Very busy wallets get a message asking them to paste the pull's signature instead.
7. **Smart wallets on Base.** The price comes from the gacha's purchase event, so a paymaster covering gas doesn't matter. The buyer and the card's recipient must both be the signed-in wallet, so a pack bought by one wallet with the card sent to another doesn't count automatically. An admin can add a manual adjustment.
8. **Base RPC.** `mainnet.base.org` refuses `eth_getLogs`. `base-rpc.publicnode.com` works for recent blocks (50,000-block range limit) but refuses older ones without a token. Use a provider key in production, especially if the window starts weeks before people check their wallets.
9. **Card-paid pulls.** No price is on-chain, so they all get the same `unpricedBonusEntries`. If tiers matter for card buyers too, we'd need Collector Crypt's own purchase data.

## For us

10. **Sybil resistance.** Free entries can be farmed with fresh wallets. Options: require some on-chain history for the free entry, collect an X/email handle, or set `baseEntries = 0` and only reward pullers.
11. **Prize per winner.** One pack per winner is assumed. If prizes differ by position, add a prize description to `Winner`.
12. **Public verifiability.** The draw seed is random and stored, and the draw can only run once, but entrants have to trust us that it wasn't re-rolled before we stored it. For public provability we could commit to the snapshot hash before the draw and derive the seed from a future block hash.
13. **Data retention and privacy.** Wallet addresses are public. Confirm whether we need a privacy notice for storing entrants' addresses and IP-based rate-limit keys.
