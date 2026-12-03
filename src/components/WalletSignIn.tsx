"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { getAddress } from "viem";
import { useAccount, useSignMessage } from "wagmi";
import { CHAIN_LABEL, type ChainKind } from "@/lib/chains";
import { CLIENT_CONFIG } from "@/lib/clientConfig";
import { connectSolana, disconnectSolana, signWithSolana, useSolanaWallets, type SolanaSession } from "./solana";
import { CopyAddress, ErrorNote } from "./ui";
import type { useAuth } from "./useAuth";

type Auth = ReturnType<typeof useAuth>;
const errText = (e: any) => e?.shortMessage ?? e?.message ?? String(e);

/**
 * Connect a wallet and sign the sign-in message. With `target`, the connected wallet must be
 * that exact address (the one the user pasted). Without it, the user picks a chain.
 */
export function WalletSignIn({
  auth,
  target,
  label = "Sign in",
  onSignedIn,
}: {
  auth: Auth;
  target?: { chain: ChainKind; address: string } | null;
  label?: string;
  onSignedIn?: () => Promise<void>;
}) {
  const [picked, setPicked] = useState<ChainKind>(CLIENT_CONFIG.chains[0] ?? "solana");
  const chain = target?.chain ?? picked;
  return (
    <div className="wallet-signin">
      {!target && CLIENT_CONFIG.chains.length > 1 && (
        <div className="segmented" role="tablist">
          {CLIENT_CONFIG.chains.map((c) => (
            <button key={c} role="tab" aria-selected={c === chain} className={c === chain ? "active" : ""} onClick={() => setPicked(c)}>
              {CHAIN_LABEL[c]} wallet
            </button>
          ))}
        </div>
      )}
      {chain === "solana" ? (
        <SolanaSignIn auth={auth} target={target?.address} label={label} onSignedIn={onSignedIn} />
      ) : (
        <BaseSignIn auth={auth} target={target?.address} label={label} onSignedIn={onSignedIn} />
      )}
    </div>
  );
}

type Props = { auth: Auth; target?: string; label: string; onSignedIn?: () => Promise<void> };

function Mismatch({ connected, target }: { connected: string; target: string }) {
  return (
    <p className="warn">
      Your connected wallet is <CopyAddress address={connected} />, not <CopyAddress address={target} />. Switch accounts in your
      wallet, or paste the connected address instead.
    </p>
  );
}

function BaseSignIn({ auth, target, label, onSignedIn }: Props) {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [error, setError] = useState<string | null>(null);
  if (!isConnected || !address) return <ConnectButton label="Connect Base wallet" />;
  if (target && getAddress(address) !== getAddress(target)) return <Mismatch connected={address} target={target} />;
  return (
    <>
      <button
        className="primary big"
        disabled={auth.signing}
        onClick={async () => {
          setError(null);
          try {
            await auth.signIn(address, (message) => signMessageAsync({ message }), onSignedIn);
          } catch (e) {
            setError(errText(e));
          }
        }}
      >
        {auth.signing ? "Check your wallet…" : label}
      </button>
      <ErrorNote error={error} />
    </>
  );
}

function SolanaSignIn({ auth, target, label, onSignedIn }: Props) {
  const wallets = useSolanaWallets();
  const [session, setSession] = useState<SolanaSession | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!session) {
    return (
      <>
        {wallets.length === 0 ? (
          <p className="muted">
            No Solana wallet found in this browser. Install{" "}
            <a href="https://phantom.com/download" target="_blank" rel="noreferrer">
              Phantom
            </a>{" "}
            or{" "}
            <a href="https://solflare.com/download" target="_blank" rel="noreferrer">
              Solflare
            </a>
            , or open this page in your wallet app's browser.
          </p>
        ) : (
          <div className="wallet-list">
            {wallets.map((w) => (
              <button
                key={w.name}
                className="secondary wallet-btn"
                disabled={!!connecting}
                onClick={async () => {
                  setError(null);
                  setConnecting(w.name);
                  try {
                    setSession(await connectSolana(w));
                  } catch (e) {
                    setError(errText(e));
                  } finally {
                    setConnecting(null);
                  }
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.icon} alt="" width={20} height={20} />
                {connecting === w.name ? "Connecting…" : w.name}
              </button>
            ))}
          </div>
        )}
        <ErrorNote error={error} />
      </>
    );
  }

  const connected = session.account.address;
  return (
    <>
      <p className="muted">
        Connected {session.wallet.name}: <CopyAddress address={connected} />{" "}
        <button
          className="link"
          onClick={async () => {
            await disconnectSolana(session);
            setSession(null);
          }}
        >
          disconnect
        </button>
      </p>
      {target && connected !== target ? (
        <Mismatch connected={connected} target={target} />
      ) : (
        <button
          className="primary big"
          disabled={auth.signing}
          onClick={async () => {
            setError(null);
            try {
              await auth.signIn(connected, (message) => signWithSolana(session, message), onSignedIn);
            } catch (e) {
              setError(errText(e));
            }
          }}
        >
          {auth.signing ? "Check your wallet…" : label}
        </button>
      )}
      <ErrorNote error={error} />
    </>
  );
}
