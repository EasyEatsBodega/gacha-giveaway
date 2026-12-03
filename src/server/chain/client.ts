import "server-only";
import { createPublicClient, http, type PublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
import { getEnv } from "../env";

export function chainFor(chainId: number) {
  return chainId === base.id ? base : baseSepolia;
}

let client: PublicClient | undefined;

export function getPublicClient(): PublicClient {
  if (!client) {
    const env = getEnv();
    client = createPublicClient({
      chain: chainFor(env.CHAIN_ID),
      transport: http(env.BASE_RPC_URL, { timeout: 15_000, retryCount: 2 }),
    }) as PublicClient;
  }
  return client;
}

/** Test hook. */
export function setPublicClient(c: PublicClient | undefined) {
  client = c;
}
