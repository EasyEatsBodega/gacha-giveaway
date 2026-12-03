import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Expose the target chain to the browser bundle so wagmi and the server always agree.
  env: {
    NEXT_PUBLIC_CHAIN_ID: process.env.CHAIN_ID ?? "8453",
  },
  // siwe/ethers are only used server-side; keep them out of the server bundle graph.
  serverExternalPackages: ["siwe", "ethers"],
  webpack: (config) => {
    // Optional peer deps pulled in by WalletConnect / MetaMask SDK that we don't use.
    config.externals.push("pino-pretty", "lokijs", "encoding");
    return config;
  },
};

export default nextConfig;
