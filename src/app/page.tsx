"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useCallback, useEffect, useState } from "react";
import { getAddress, isAddress } from "viem";
import { useAccount } from "wagmi";
import { api } from "@/components/api";
import { useAuth } from "@/components/useAuth";
import { Card, Checks, CopyAddress, ErrorNote, fmtDate, TxLink, type Check } from "@/components/ui";

type Tier = { name: string; minPriceUsdc: string; bonusEntries: number };
type Giveaway = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  open: boolean;
  purchaseWindowStart: string;
  purchaseWindowEnd: string;
  entriesCloseAt: string;
  baseEntries: number;
  maxBonusEntries: number | null;
  numWinners: number;
  tiers: Tier[];
};
type Purchase = { id: string; txHash: string; qualifies: boolean; checks: Check[]; amountUsdc: string | null; timestamp: string | null };
type Breakdown = {
  base: number;
  bonus: number;
  capped: boolean;
  adjustment: number;
  total: number;
  purchases: { txHash: string; tier: string | null; bonus: number }[];
};
type Preview = { address: string; purchases: Purchase[]; breakdown: Breakdown; entered: boolean; scanError: string | null };
type MyEntry = {
  walletAddress: string;
  entered: boolean;
  status: string | null;
  disqualifiedReason: string | null;
  purchases: Purchase[];
  breakdown: Breakdown;
  winner: { position: number; fulfilled: boolean; ripTxHash: string | null; transferTxHash: string | null; cardId: string | null } | null;
};

export default function Home() {
  const [data, setData] = useState<{ giveaway: Giveaway | null; chainId: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    api("/api/giveaway").then(setData).catch((e) => setLoadError(e.message));
  }, []);

  return (
    <main className="shell">
      <header className="topbar">
        <span className="brand">Pack Giveaway</span>
        <ConnectButton showBalance={false} chainStatus="none" accountStatus="address" />
      </header>
      {loadError && <ErrorNote error={loadError} />}
      {!data && !loadError && <p className="muted">Loading…</p>}
      {data && !data.giveaway && (
        <Card title="No giveaway right now">
          <p className="muted">Check back soon.</p>
        </Card>
      )}
      {data?.giveaway && <GiveawayView g={data.giveaway} chainId={data.chainId} />}
    </main>
  );
}

function GiveawayView({ g, chainId }: { g: Giveaway; chainId: number }) {
  const auth = useAuth();
  const signedIn = auth.me?.address ?? null;

  return (
    <>
      <section className="hero">
        <p className="eyebrow">{g.open ? `Entries close ${fmtDate(g.entriesCloseAt)}` : g.status === "DRAWN" ? "Winners drawn" : "Entries closed"}</p>
        <h1>{g.name}</h1>
        {g.description && <p className="lede">{g.description}</p>}
        <div className="how">
          <div>
            <strong>{g.baseEntries}</strong>
            <span>{g.baseEntries === 1 ? "entry" : "entries"} for everyone who signs up, purchase or not</span>
          </div>
          <div>
            <strong>+ bonus</strong>
            <span>
              for each pack bought {fmtDate(g.purchaseWindowStart)} – {fmtDate(g.purchaseWindowEnd)}
              {g.maxBonusEntries !== null && ` (up to ${g.maxBonusEntries} bonus)`}
            </span>
          </div>
          <div>
            <strong>{g.numWinners}</strong>
            <span>{g.numWinners === 1 ? "winner" : "winners"}, drawn at random weighted by entries</span>
          </div>
        </div>
        {g.tiers.length > 0 && (
          <table className="tiers">
            <thead>
              <tr>
                <th>Pack tier</th>
                <th>Paid at least</th>
                <th>Bonus entries per pack</th>
              </tr>
            </thead>
            <tbody>
              {g.tiers.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>${Number(t.minPriceUsdc).toLocaleString()}</td>
                  <td>+{t.bonusEntries}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {signedIn ? (
        <MyEntryView g={g} chainId={chainId} wallet={signedIn} onSignOut={auth.signOut} />
      ) : g.open ? (
        <EnterFlow g={g} chainId={chainId} auth={auth} />
      ) : (
        <Card title="Already entered?">
          <p className="muted">Connect and sign in with your wallet to see your entries and whether you won.</p>
          <SignInOnly auth={auth} />
        </Card>
      )}
    </>
  );
}

function SignInOnly({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const { address, isConnected } = useAccount();
  const [error, setError] = useState<string | null>(null);
  if (!isConnected || !address) return <ConnectButton label="Connect wallet" />;
  return (
    <>
      <button className="primary" disabled={auth.signing} onClick={() => auth.signIn(address).catch((e) => setError(e.shortMessage ?? e.message))}>
        {auth.signing ? "Check your wallet…" : "Sign in"}
      </button>
      <ErrorNote error={error} />
    </>
  );
}

function EnterFlow({ g, chainId, auth }: { g: Giveaway; chainId: number; auth: ReturnType<typeof useAuth> }) {
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { address: connected, isConnected } = useAccount();

  const valid = isAddress(pasted.trim(), { strict: false });
  const target = valid ? getAddress(pasted.trim()) : null;
  const matches = !!(target && connected && getAddress(connected) === target);

  async function check() {
    if (!target) return;
    setChecking(true);
    setError(null);
    try {
      setPreview(await api<Preview>("/api/giveaway/check", { body: { giveawayId: g.id, address: target } }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  async function signAndEnter() {
    if (!target) return;
    setError(null);
    try {
      await auth.signIn(target);
      await api("/api/entries", { body: { giveawayId: g.id } });
      await auth.refresh();
    } catch (e: any) {
      setError(e.shortMessage ?? e.message);
    }
  }

  return (
    <>
      <Card title="1. Paste your wallet address">
        <p className="muted">Use the Base wallet you bought packs with. No purchase? You still get {g.baseEntries} entry.</p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <input
            value={pasted}
            onChange={(e) => {
              setPasted(e.target.value);
              setPreview(null);
            }}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            aria-label="Wallet address"
          />
          <button className="primary" disabled={!valid || checking}>
            {checking ? "Checking…" : "Check"}
          </button>
        </form>
        {pasted && !valid && <p className="error">That doesn't look like a wallet address.</p>}
        {preview && <PreviewResult preview={preview} chainId={chainId} />}
      </Card>

      {preview && target && (
        <Card title="2. Confirm it's your wallet">
          <p className="muted">
            Connect <CopyAddress address={target} /> and sign a message. Signing is free and doesn't send a transaction.
            Any prize goes to this wallet.
          </p>
          {!isConnected ? (
            <ConnectButton label="Connect wallet" />
          ) : !matches ? (
            <p className="warn">
              Your connected wallet is <CopyAddress address={connected!} />, not the one you pasted. Switch accounts in your wallet, or
              paste the connected address instead.
            </p>
          ) : (
            <button className="primary big" disabled={auth.signing} onClick={signAndEnter}>
              {auth.signing ? "Check your wallet…" : preview.entered ? "Sign in" : `Sign & enter with ${preview.breakdown.total} entries`}
            </button>
          )}
        </Card>
      )}
      <ErrorNote error={error} />
    </>
  );
}

function PreviewResult({ preview, chainId }: { preview: Preview; chainId: number }) {
  const buys = preview.purchases.filter((p) => p.qualifies);
  return (
    <div className="preview">
      {preview.scanError && <p className="warn">{preview.scanError}</p>}
      <p className="big-number">
        {preview.breakdown.total} <span>{preview.breakdown.total === 1 ? "entry" : "entries"}</span>
      </p>
      <p className="muted">
        {preview.scanError
          ? "Purchases couldn't be checked just now. You can still enter; your purchases are re-checked before the draw."
          : buys.length === 0
          ? "We didn't find a qualifying pack purchase from this wallet. You can still enter with the base entry."
          : `${buys.length} qualifying pack ${buys.length === 1 ? "purchase" : "purchases"} found: ${preview.breakdown.base} base + ${preview.breakdown.bonus} bonus${preview.breakdown.capped ? " (capped)" : ""}.`}
      </p>
      <PurchaseList purchases={preview.purchases} breakdown={preview.breakdown} chainId={chainId} />
    </div>
  );
}

function PurchaseList({ purchases, breakdown, chainId }: { purchases: Purchase[]; breakdown: Breakdown; chainId: number }) {
  if (!purchases.length) return null;
  return (
    <ul className="purchases">
      {purchases.map((p) => {
        const b = breakdown.purchases.find((x) => x.txHash === p.txHash);
        return (
          <li key={p.id}>
            <div className="purchase-line">
              <TxLink chainId={chainId} hash={p.txHash} />
              <span>{p.amountUsdc ? `$${Number(p.amountUsdc).toLocaleString()}` : "—"}</span>
              <span>{p.qualifies ? (b?.tier ? `${b.tier} · +${b.bonus}` : "No matching tier") : "Doesn't qualify"}</span>
            </div>
            {!p.qualifies && (
              <details>
                <summary>Why?</summary>
                <Checks checks={p.checks} />
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MyEntryView({ g, chainId, wallet, onSignOut }: { g: Giveaway; chainId: number; wallet: string; onSignOut: () => Promise<void> }) {
  const [entry, setEntry] = useState<MyEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState("");
  const [manual, setManual] = useState<{ stored: boolean; checks: Check[] | null } | null>(null);

  const load = useCallback(async () => {
    setEntry(await api<MyEntry>(`/api/entries/me?giveawayId=${g.id}`));
  }, [g.id]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  if (!entry) return <p className="muted">Loading your entry…</p>;

  return (
    <Card
      title={entry.entered ? "You're in" : "Signed in"}
      aside={
        <button className="link" onClick={onSignOut}>
          Sign out
        </button>
      }
    >
      <p className="muted">
        Wallet <CopyAddress address={wallet} />. Any prize is sent only to this wallet.
      </p>

      {entry.winner && (
        <div className="winner-banner">
          <strong>🎉 You won{g.numWinners > 1 ? ` (winner #${entry.winner.position})` : ""}!</strong>
          {entry.winner.fulfilled ? (
            <p>
              Your card has been sent. Pack opening: <TxLink chainId={chainId} hash={entry.winner.ripTxHash} />. Transfer to you:{" "}
              <TxLink chainId={chainId} hash={entry.winner.transferTxHash} />
              {entry.winner.cardId && ` (token #${entry.winner.cardId})`}
            </p>
          ) : (
            <p>We'll open your pack and send the card to this wallet soon.</p>
          )}
        </div>
      )}
      {g.status === "DRAWN" && entry.entered && !entry.winner && <p className="muted">Winners have been drawn. Not this time, thanks for entering!</p>}

      {entry.status === "DISQUALIFIED" ? (
        <p className="error">This entry was disqualified{entry.disqualifiedReason ? `: ${entry.disqualifiedReason}` : "."}</p>
      ) : (
        <p className="big-number">
          {entry.breakdown.total} <span>{entry.breakdown.total === 1 ? "entry" : "entries"}</span>
        </p>
      )}
      <p className="muted">
        {entry.breakdown.base} base + {entry.breakdown.bonus} bonus
        {entry.breakdown.capped && " (capped)"}
        {entry.breakdown.adjustment !== 0 && ` ${entry.breakdown.adjustment > 0 ? "+" : "−"} ${Math.abs(entry.breakdown.adjustment)} adjustment`}
      </p>
      <PurchaseList purchases={entry.purchases} breakdown={entry.breakdown} chainId={chainId} />

      {g.open && (
        <>
          <div className="row">
            <button className="primary" disabled={!!busy} onClick={() => run("enter", () => api("/api/entries", { body: { giveawayId: g.id } }))}>
              {busy === "enter" ? "Working…" : entry.entered ? "Refresh my purchases" : "Enter the giveaway"}
            </button>
          </div>
          {entry.entered && (
            <details className="manual">
              <summary>Bought a pack but it's not listed?</summary>
              <p className="muted">Paste the purchase transaction hash from BaseScan. It only counts if this wallet sent it.</p>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  run("tx", async () => {
                    setManual(await api("/api/entries/purchases", { body: { giveawayId: g.id, txHash: txHash.trim() } }));
                    setTxHash("");
                  });
                }}
              >
                <input value={txHash} onChange={(e) => setTxHash(e.target.value)} placeholder="0x… transaction hash" spellCheck={false} />
                <button className="primary" disabled={!!busy || !/^0x[0-9a-fA-F]{64}$/.test(txHash.trim())}>
                  {busy === "tx" ? "Checking…" : "Add"}
                </button>
              </form>
              {manual && !manual.stored && (
                <>
                  <p className="error">That transaction wasn't sent by this wallet, so it can't count.</p>
                  <Checks checks={manual.checks} />
                </>
              )}
            </details>
          )}
        </>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}
