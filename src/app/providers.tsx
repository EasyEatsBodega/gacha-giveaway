"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { getDefaultConfig, RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";

const chain = process.env.NEXT_PUBLIC_CHAIN_ID === String(baseSepolia.id) ? baseSepolia : base;

const config = getDefaultConfig({
  appName: "Pack Giveaway",
  // WalletConnect-based wallets need a project id from https://cloud.reown.com
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "walletconnect-project-id-missing",
  chains: [chain],
  ssr: true,
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={darkTheme({ accentColor: "#f5b942", accentColorForeground: "#1a1406" })} modalSize="compact">
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

export const TARGET_CHAIN_ID = chain.id;
