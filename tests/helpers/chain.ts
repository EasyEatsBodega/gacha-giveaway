import { getAddress, type Address } from "viem";
import { setChainServices } from "@/server/verification";
import { BaseNftTransferVerifier, BasePurchaseVerifier, BaseUsdcPurchaseScanner } from "@/server/verification/base";
import { FakeChain, PURCHASE_SELECTOR } from "../fixtures/base-chain";
import { GACHA, NFT, USDC } from "../test-env";

/** Wire the real Base verifier/scanner to a FakeChain and install it app-wide. */
export function useFakeChain(opts: { selectors?: string[]; chunkBlocks?: number } = {}) {
  const chain = new FakeChain();
  const client = chain.reader();
  const gachaContracts = [getAddress(GACHA)] as Address[];
  const services = {
    verifier: new BasePurchaseVerifier({ client, gachaContracts, purchaseSelectors: opts.selectors ?? [PURCHASE_SELECTOR], usdc: getAddress(USDC) }),
    scanner: new BaseUsdcPurchaseScanner({ client, usdc: getAddress(USDC), gachaContracts, chunkBlocks: opts.chunkBlocks ?? 1_000_000 }),
    transfers: new BaseNftTransferVerifier({ client, nftContracts: [getAddress(NFT)] }),
  };
  setChainServices(services);
  return { chain, services };
}
