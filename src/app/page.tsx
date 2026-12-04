"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/api";
import { useAuth } from "@/components/useAuth";
import { WalletSignIn } from "@/components/WalletSignIn";
import { Card, ChainBadge, Checks, CopyAddress, ErrorNote, fmtDate, TxLink, type Check } from "@/components/ui";
import { CHAIN_LABEL, normalizeAnyAddress, type ChainKind } from "@/lib/chains";
import { CLIENT_CONFIG } from "@/lib/clientConfig";
import { EVM_TX_HASH_RE, SOLANA_SIG_RE, shortAddress } from "@/lib/format";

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
  unpricedBonusEntries: number;
  numWinners: number;
  tiers: Tier[];
};
type Pull = {
  id: string;
  chain: ChainKind;
  txHash: string;
  cardId: string;
  qualifies: boolean;
  checks: Check[];
  amountUsdc: string | null;
  timestamp: string | null;
};
type Breakdown = {
  base: number;
  bonus: number;
  capped: boolean;
  adjustment: number;
  total: number;
  pulls: { key: string; tier: string | null; bonus: number }[];
};
type Preview = { address: string; chain: ChainKind; purchases: Pull[]; breakdown: Breakdown; entered: boolean; scanError: string | null };
type MyEntry = {
  entered: boolean;
  status: string | null;
  disqualifiedReason: string | null;
  purchases: Pull[];
  breakdown: Breakdown;
  winner: { position: number; fulfilled: boolean; ripTxHash: string | null; transferTxHash: string | null; cardId: string | null } | null;
};

const chainList = CLIENT_CONFIG.chains.map((c) => CHAIN_LABEL[c]).join(" or ");
const errText = (e: any) => e?.shortMessage ?? e?.message ?? String(e);

export default function Home() {
  const [data, setData] = useState<{ giveaway: Giveaway | null } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    api("/api/giveaway").then(setData).catch((e) => setLoadError(e.message));
  }, []);

  return (
    <main className="shell">
      <header className="topbar">
        <span className="brand">Pack Giveaway</span>
      </header>
      {loadError && <ErrorNote error={loadError} />}
      {!data && !loadError && <p className="muted">Loading…</p>}
      {data && !data.giveaway && (
        <Card title="No giveaway right now">
          <p className="muted">Check back soon.</p>
        </Card>
      )}
      {data?.giveaway && <GiveawayView g={data.giveaway} />}
    </main>
  );
}

function GiveawayView({ g }: { g: Giveaway }) {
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
            <span>{g.baseEntries === 1 ? "entry" : "entries"} for every wallet that signs up, pulls or not</span>
          </div>
          <div>
            <strong>+ bonus</strong>
            <span>
              for each pack pulled from the Collector Crypt gacha {fmtDate(g.purchaseWindowStart)} – {fmtDate(g.purchaseWindowEnd)}
              {g.maxBonusEntries !== null && ` (up to ${g.maxBonusEntries} bonus)`}
            </span>
          </div>
          <div>
            <strong>{g.numWinners}</strong>
            <span>{g.numWinners === 1 ? "winner" : "winners"}, drawn at random weighted by entries</span>
          </div>
        </div>
        <table className="tiers">
          <thead>
            <tr>
              <th>Pack</th>
              <th>Paid</th>
              <th>Bonus entries per pull</th>
            </tr>
          </thead>
          <tbody>
            {g.tiers.map((t) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>${Number(t.minPriceUsdc).toLocaleString()}+ USDC</td>
                <td>+{t.bonusEntries}</td>
              </tr>
            ))}
            <tr>
              <td>Any other pull</td>
              <td className="muted">card, SOL, or a price we can't see</td>
              <td>+{g.unpricedBonusEntries}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {signedIn ? (
        <MyEntryView g={g} wallet={signedIn} onSignOut={auth.signOut} />
      ) : g.open ? (
        <EnterFlow g={g} auth={auth} />
      ) : (
        <Card title="Already entered?">
          <p className="muted">Sign in with your wallet to see your entries and whether you won.</p>
          <WalletSignIn auth={auth} />
        </Card>
      )}
    </>
  );
}

function EnterFlow({ g, auth }: { g: Giveaway; auth: ReturnType<typeof useAuth> }) {
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = normalizeAnyAddress(pasted);
  const enabled = !!target && CLIENT_CONFIG.chains.includes(target.chain);

  async function check() {
    if (!target || !enabled) return;
    setChecking(true);
    setError(null);
    try {
      setPreview(await api<Preview>("/api/giveaway/check", { body: { giveawayId: g.id, address: target.address } }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <Card title="1. Paste your wallet address">
        <p className="muted">
          Use the {chainList} wallet your pulled cards landed in. No pulls? You still get {g.baseEntries} {g.baseEntries === 1 ? "entry" : "entries"}.
        </p>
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
            placeholder={CLIENT_CONFIG.chains.includes("solana") ? "Solana address (or 0x… for Base)" : "0x…"}
            spellCheck={false}
            autoComplete="off"
            aria-label="Wallet address"
          />
          <button className="primary" disabled={!enabled || checking}>
            {checking ? "Checking…" : "Check"}
          </button>
        </form>
        {pasted.trim() && !target && <p className="error">That doesn't look like a {chainList} wallet address.</p>}
        {target && !enabled && <p className="error">{CHAIN_LABEL[target.chain]} wallets aren't part of this giveaway.</p>}
        {target && enabled && !preview && (
          <p className="muted small">
            <ChainBadge chain={target.chain} /> {CHAIN_LABEL[target.chain]} wallet
          </p>
        )}
        {preview && <PreviewResult preview={preview} />}
      </Card>

      {preview && (
        <Card title="2. Confirm it's your wallet">
          <p className="muted">
            Connect <CopyAddress address={preview.address} /> and sign a message. Signing is free and doesn't send a transaction. Any
            prize goes to this wallet.
          </p>
          <WalletSignIn
            auth={auth}
            target={{ chain: preview.chain, address: preview.address }}
            label={preview.entered ? "Sign in" : `Sign & enter with ${preview.breakdown.total} ${preview.breakdown.total === 1 ? "entry" : "entries"}`}
            onSignedIn={async () => {
              await api("/api/entries", { body: { giveawayId: g.id } });
            }}
          />
        </Card>
      )}
      <ErrorNote error={error} />
    </>
  );
}

function PreviewResult({ preview }: { preview: Preview }) {
  const pulls = preview.purchases.filter((p) => p.qualifies);
  return (
    <div className="preview">
      {preview.scanError && <p className="warn">{preview.scanError}</p>}
      <p className="big-number">
        {preview.breakdown.total} <span>{preview.breakdown.total === 1 ? "entry" : "entries"}</span>
      </p>
      <p className="muted">
        {preview.scanError
          ? "Pulls couldn't be checked just now. You can still enter; pulls are re-checked before the draw."
          : pulls.length === 0
            ? "We didn't find a gacha pull in this wallet during the giveaway window. You can still enter with the base entry."
            : `${pulls.length} gacha ${pulls.length === 1 ? "pull" : "pulls"} found: ${preview.breakdown.base} base + ${preview.breakdown.bonus} bonus${preview.breakdown.capped ? " (capped)" : ""}.`}
      </p>
      <PullList pulls={preview.purchases} breakdown={preview.breakdown} />
    </div>
  );
}

function PullList({ pulls, breakdown }: { pulls: Pull[]; breakdown: Breakdown }) {
  if (!pulls.length) return null;
  return (
    <ul className="purchases">
      {pulls.map((p) => {
        const b = breakdown.pulls.find((x) => x.key === `${p.txHash}:${p.cardId}`);
        return (
          <li key={p.id}>
            <div className="purchase-line">
              <TxLink chain={p.chain} hash={p.txHash} label={p.timestamp ? fmtDate(p.timestamp) : undefined} />
              <span className="muted" title={p.cardId}>
                card {shortAddress(p.cardId.split(":").pop()!)}
              </span>
              <span>{p.amountUsdc ? `$${Number(p.amountUsdc).toLocaleString()}` : "—"}</span>
              <span>{p.qualifies ? `${b?.tier ?? "—"} · +${b?.bonus ?? 0}` : "Doesn't count"}</span>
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

function MyEntryView({ g, wallet, onSignOut }: { g: Giveaway; wallet: string; onSignOut: () => Promise<void> }) {
  const [entry, setEntry] = useState<MyEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState("");
  const [manual, setManual] = useState<{ stored: number; checks: Check[] | null } | null>(null);
  const chain = normalizeAnyAddress(wallet)?.chain ?? "solana";
  const tx = txHash.trim();
  const txValid = chain === "solana" ? SOLANA_SIG_RE.test(tx) : EVM_TX_HASH_RE.test(tx);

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
    } catch (e) {
      setError(errText(e));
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
        <ChainBadge chain={chain} /> Wallet <CopyAddress address={wallet} />. Any prize is sent only to this wallet.
      </p>

      {entry.winner && (
        <div className="winner-banner">
          <strong>🎉 You won{g.numWinners > 1 ? ` (winner #${entry.winner.position})` : ""}!</strong>
          {entry.winner.fulfilled ? (
            <p>
              Your card has been sent. Pack opening: <TxLink hash={entry.winner.ripTxHash} />. Transfer to you:{" "}
              <TxLink chain={chain} hash={entry.winner.transferTxHash} />
              {entry.winner.cardId && ` (card ${shortAddress(entry.winner.cardId.split(":").pop()!)})`}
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
      <PullList pulls={entry.purchases} breakdown={entry.breakdown} />

      {g.open && (
        <>
          <div className="row">
            <button className="primary" disabled={!!busy} onClick={() => run("enter", () => api("/api/entries", { body: { giveawayId: g.id } }))}>
              {busy === "enter" ? "Working…" : entry.entered ? "Refresh my pulls" : "Enter the giveaway"}
            </button>
          </div>
          {entry.entered && (
            <details className="manual">
              <summary>Pulled a pack but it's not listed?</summary>
              <p className="muted">
                Paste the pull's transaction {chain === "solana" ? "signature from Solscan" : "hash from BaseScan"}. It only counts if the
                card went from the gacha to this wallet.
              </p>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  run("tx", async () => {
                    setManual(await api("/api/entries/purchases", { body: { giveawayId: g.id, txHash: tx } }));
                    setTxHash("");
                  });
                }}
              >
                <input
                  value={txHash}
                  onChange={(e) => setTxHash(e.target.value)}
                  placeholder={chain === "solana" ? "Transaction signature" : "0x… transaction hash"}
                  spellCheck={false}
                />
                <button className="primary" disabled={!!busy || !txValid}>
                  {busy === "tx" ? "Checking…" : "Add"}
                </button>
              </form>
              {manual && manual.stored > 0 && <p className="ok">Added {manual.stored === 1 ? "1 card" : `${manual.stored} cards`}.</p>}
              {manual && manual.stored === 0 && (
                <>
                  <p className="error">No new gacha pull to this wallet in that transaction (or it's already counted).</p>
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
