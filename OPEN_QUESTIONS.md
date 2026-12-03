# Open questions

## For Collector Crypt

1. **Contract addresses on Base.** Which contract(s) sell packs? These go in `GACHA_CONTRACT_ADDRESSES`. We have not guessed any.
2. **Purchase function and event.** What is the selector of the pack-purchase function (`GACHA_PURCHASE_SELECTORS`)? Is there a purchase event with pack type, price and buyer? If so, we should decode it in `BasePurchaseVerifier.checkPackPurchase` (marked `TODO(collector-crypt)`). That would be more reliable than inferring the tier from the USDC amount.
3. **How are packs paid for?** We detect purchases by scanning USDC `Transfer`s sent from the wallet. If packs can be bought with ETH, a card or another token, the scanner misses them; entrants can still paste the tx hash, but it may have no USDC amount and so get no tier. Where does the USDC go: the gacha contract or a treasury?
4. **Pack tiers.** What are the tiers and prices? Is tier fixed by price, or can two packs cost the same and be different tiers? This decides whether "highest tier whose minimum price ≤ USDC paid" is the right rule.
5. **Where pack opening and card delivery happen.** Are the opened cards NFTs on Base, or only on Solana? The "mark prize sent" check verifies an ERC-721/1155 transfer on Base. If cards live on Solana, we'll need a Solana `TransferVerifier`; the interface is already in `src/server/verification/types.ts`.
6. **Embedded and email-login wallets.** Can Collector Crypt's embedded or email wallets sign an arbitrary SIWE message (`personal_sign`) for an external site? If not, those users can't confirm their wallet here.
7. **Smart-wallet purchases.** With ERC-4337 smart wallets (Coinbase Smart Wallet), the purchase transaction's `from` is a bundler and `to` is the EntryPoint, so checks 2 and 3 fail. If the USDC goes straight to a gacha contract, the scanner still finds and stores these, and admins can see them flagged and give entries with a manual adjustment. If smart-wallet buyers are common, we should decode `UserOperationEvent` and treat the smart-wallet `sender` as the payer.

## For us

8. **Multiple packs.** Bonuses currently add up across every qualifying purchase (with an optional per-wallet cap). Is that the intent, or should only the best tier count?
9. **Sybil resistance.** Free entries can be farmed with fresh wallets. Options: require some on-chain history for the free entry, collect an X/email handle, or set `baseEntries = 0` and only reward buyers.
10. **Prize per winner.** One pack per winner is assumed. If prizes differ by position, add a prize description to `Winner`.
11. **Public verifiability.** The draw seed is random and stored, and the draw can only run once, but entrants have to trust us that it wasn't re-rolled before we stored it. For public provability we could commit to the snapshot hash before the draw and derive the seed from a future Base block hash.
12. **Data retention and privacy.** Wallet addresses are public. Confirm whether we need a privacy notice for storing entrants' addresses and IP-based rate-limit keys.
