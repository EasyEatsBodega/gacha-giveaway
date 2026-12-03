import "server-only";
import { getEnv } from "../env";
import { getPublicClient } from "../chain/client";
import { BaseNftTransferVerifier, BasePurchaseVerifier, BaseUsdcPurchaseScanner } from "./base";
import type { PurchaseScanner, PurchaseVerifier, TransferVerifier } from "./types";

export type ChainServices = {
  verifier: PurchaseVerifier;
  scanner: PurchaseScanner;
  transfers: TransferVerifier;
};

let override: ChainServices | undefined;

/** The chain implementation in use. Add a Solana branch here later. */
export function chainServices(): ChainServices {
  if (override) return override;
  const env = getEnv();
  const client = getPublicClient();
  return {
    verifier: new BasePurchaseVerifier({
      client,
      gachaContracts: env.GACHA_CONTRACT_ADDRESSES,
      purchaseSelectors: env.GACHA_PURCHASE_SELECTORS,
      usdc: env.USDC_CONTRACT_ADDRESS,
    }),
    scanner: new BaseUsdcPurchaseScanner({
      client,
      usdc: env.USDC_CONTRACT_ADDRESS,
      gachaContracts: env.GACHA_CONTRACT_ADDRESSES,
      chunkBlocks: env.LOG_SCAN_CHUNK_BLOCKS,
    }),
    transfers: new BaseNftTransferVerifier({ client, nftContracts: env.CARD_NFT_CONTRACT_ADDRESSES }),
  };
}

/** Test hook. */
export function setChainServices(s: ChainServices | undefined) {
  override = s;
}
