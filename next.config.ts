import type { NextConfig } from "next";

// Optional deps of wallet SDKs that this app never uses. Resolving them to an empty module
// keeps webpack from failing on packages that aren't installed.
const UNUSED_OPTIONAL_DEPS = [
  "pino-pretty",
  "lokijs",
  "encoding",
  "@react-native-async-storage/async-storage", // MetaMask SDK (React Native only)
  // @coinbase/cdp-sdk (via @base-org/account) x402 payment helpers
  "@x402/core/client",
  "@x402/evm",
  "@x402/evm/exact/client",
  "@x402/evm/upto/client",
  "@x402/svm/exact/client",
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Expose the target chain to the browser bundle so wagmi and the server always agree.
  env: {
    NEXT_PUBLIC_CHAIN_ID: process.env.CHAIN_ID ?? "8453",
  },
  // siwe/ethers are only used server-side.
  serverExternalPackages: ["siwe", "ethers"],
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      ...Object.fromEntries(UNUSED_OPTIONAL_DEPS.map((m) => [m, false])),
    };
    return config;
  },
};

export default nextConfig;
