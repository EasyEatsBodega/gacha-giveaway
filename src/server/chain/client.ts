import "server-only";
import { createPublicClient, http, type PublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
import { getEnv } from "../env";

export function chainFor(chainId: number) {
  return chainId === base.id ? base : baseSepolia;
}

let client: PublicClient | undefined;

/**
 * Base client used to verify EVM sign-in signatures (EIP-1271 / EIP-6492 smart wallets need an
 * RPC). Falls back to the public Base endpoint when Base pull detection isn't enabled.
 */
export function getPublicClient(): PublicClient {
  if (!client) {
    const env = getEnv();
    const chain = chainFor(env.CHAIN_ID);
    client = createPublicClient({
      chain,
      transport: http(env.BASE_RPC_URL ?? chain.rpcUrls.default.http[0], { timeout: 15_000, retryCount: 2 }),
    }) as PublicClient;
  }
  return client;
}

/** Test hook. */
export function setPublicClient(c: PublicClient | undefined) {
  client = c;
}
