import { getAddress } from "viem";
import { setChainServices, baseImpl, solanaImpl } from "@/server/verification";
import { FakeBase } from "../fixtures/base-chain";
import { FakeSolana } from "../fixtures/solana-chain";
import { BASE_GACHA, BASE_REVEAL, NFT, SOL_GACHA, SOL_USDC, USDC } from "../test-env";

/** Wire the real Base and Solana verifiers/scanners to in-memory fakes and install them app-wide. */
export function useFakeChains(opts: { chunkBlocks?: number; maxSignaturesPerScan?: number } = {}) {
  const base = new FakeBase();
  const solana = new FakeSolana();
  const services = {
    base: baseImpl({
      client: base.reader(),
      gachaAddresses: [getAddress(BASE_GACHA)],
      revealContracts: [getAddress(BASE_REVEAL)],
      cardContracts: [getAddress(NFT)],
      usdc: getAddress(USDC),
      chunkBlocks: opts.chunkBlocks ?? 1_000_000,
    }),
    solana: solanaImpl({ rpc: solana.reader(), gachaAddresses: [SOL_GACHA], usdcMint: SOL_USDC, maxSignaturesPerScan: opts.maxSignaturesPerScan }),
  };
  setChainServices(services);
  return { base, solana, services };
}
