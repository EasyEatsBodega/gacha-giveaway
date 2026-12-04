// Env shared by global setup and every test file.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/bogo_test";

export const ADMIN = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
export const BASE_GACHA = "0x1111111111111111111111111111111111111111";
export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const NFT = "0x2222222222222222222222222222222222222222";
export const BASE_REVEAL = "0x3333333333333333333333333333333333333333";
// Synthetic Solana gacha address for tests (not Collector Crypt's).
export const SOL_GACHA = "GachaTest1111111111111111111111111111111111";
export const SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const APP_DOMAIN = "giveaway.test";
export const ORIGIN = `https://${APP_DOMAIN}`;

export const TEST_ENV: Record<string, string> = {
  DATABASE_URL: TEST_DATABASE_URL,
  SESSION_SECRET: "test-secret-test-secret-test-secret-test-secret",
  APP_DOMAIN,
  ENABLED_CHAINS: "solana,base",
  ADMIN_WALLETS: ADMIN,
  SOLANA_RPC_URL: "http://127.0.0.1:1/unused",
  SOLANA_CLUSTER: "mainnet",
  SOLANA_GACHA_ADDRESSES: SOL_GACHA,
  SOLANA_USDC_MINT: SOL_USDC,
  CHAIN_ID: "8453",
  BASE_RPC_URL: "http://127.0.0.1:1/unused",
  BASE_GACHA_ADDRESSES: BASE_GACHA,
  BASE_REVEAL_CONTRACTS: BASE_REVEAL,
  BASE_CARD_CONTRACTS: NFT,
  USDC_CONTRACT_ADDRESS: USDC,
};
