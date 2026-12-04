"use client";

// Solana wallets via the Wallet Standard (Phantom, Solflare, Backpack, Glow… all register
// themselves on window). No wallet-adapter dependency needed for connect + signMessage.
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import bs58 from "bs58";
import { useEffect, useState } from "react";

type ConnectFeature = { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }> };
type DisconnectFeature = { disconnect(): Promise<void> };
type SignMessageFeature = {
  signMessage(...inputs: { account: WalletAccount; message: Uint8Array }[]): Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;
};

const canSignIn = (w: Wallet) =>
  "standard:connect" in w.features && "solana:signMessage" in w.features && w.chains.some((c) => c.startsWith("solana:"));

/** Installed Solana wallets that can sign a message. Updates as extensions register. */
export function useSolanaWallets() {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  useEffect(() => {
    const api = getWallets();
    const update = () => setWallets(api.get().filter(canSignIn));
    update();
    const offs = [api.on("register", update), api.on("unregister", update)];
    return () => offs.forEach((off) => off());
  }, []);
  return wallets;
}

export type SolanaSession = { wallet: Wallet; account: WalletAccount };

export async function connectSolana(wallet: Wallet): Promise<SolanaSession> {
  const { accounts } = await (wallet.features["standard:connect"] as ConnectFeature).connect();
  const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
  if (!account) throw new Error(`${wallet.name} didn't share an account`);
  return { wallet, account };
}

export async function disconnectSolana(s: SolanaSession | null) {
  const f = s?.wallet.features["standard:disconnect"] as DisconnectFeature | undefined;
  await f?.disconnect().catch(() => {});
}

/** Sign the server's sign-in message; returns the base58 signature the server expects. */
export async function signWithSolana(s: SolanaSession, message: string) {
  const [out] = await (s.wallet.features["solana:signMessage"] as SignMessageFeature).signMessage({
    account: s.account,
    message: new TextEncoder().encode(message),
  });
  if (!out) throw new Error("The wallet didn't return a signature");
  return bs58.encode(out.signature);
}
