// Env shared by global setup and every test file.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/bogo_test";

export const ADMIN = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
export const GACHA = "0x1111111111111111111111111111111111111111";
export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const NFT = "0x2222222222222222222222222222222222222222";
export const APP_DOMAIN = "bogo.test";
export const ORIGIN = `https://${APP_DOMAIN}`;

export const TEST_ENV: Record<string, string> = {
  DATABASE_URL: TEST_DATABASE_URL,
  SESSION_SECRET: "test-secret-test-secret-test-secret-test-secret",
  APP_DOMAIN,
  CHAIN_ID: "8453",
  BASE_RPC_URL: "http://127.0.0.1:1/unused",
  GACHA_CONTRACT_ADDRESSES: GACHA,
  USDC_CONTRACT_ADDRESS: USDC,
  ADMIN_WALLETS: ADMIN,
  GACHA_PURCHASE_SELECTORS: "0xa0712d68",
  CARD_NFT_CONTRACT_ADDRESSES: NFT,
};
