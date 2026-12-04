"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/api";
import { useAuth } from "@/components/useAuth";
import { Card, ChainBadge, Checks, CopyAddress, ErrorNote, ExplorerLink, fmtDate, TxLink, type Check } from "@/components/ui";
import { WalletSignIn } from "@/components/WalletSignIn";
import { chainOf } from "@/lib/chains";
import { shortAddress } from "@/lib/format";

type Tier = { id?: string; name: string; minPriceUsdc: string; bonusEntries: number };
type Giveaway = {
  id: string;
  name: string;
  description: string | null;
  status: "DRAFT" | "OPEN" | "CLOSED" | "DRAWN";
  purchaseWindowStart: string;
  purchaseWindowEnd: string;
  entriesCloseAt: string;
  baseEntries: number;
  maxBonusEntries: number | null;
  unpricedBonusEntries: number;
  numWinners: number;
  tiers: Tier[];
  entryCount?: number;
};
type Tab = "giveaways" | "budget" | "audit";

export default function AdminPage() {
  const auth = useAuth();
  const [tab, setTab] = useState<Tab>("giveaways");

  let body;
  if (!auth.me) body = <p className="muted">Loading…</p>;
  else if (!auth.me.address)
    body = (
      <Card title="Admin sign-in">
        <p className="muted">Connect an admin wallet (listed in ADMIN_WALLETS) and sign in.</p>
        <WalletSignIn auth={auth} />
      </Card>
    );
  else if (!auth.me.isAdmin)
    body = (
      <Card title="Not an admin">
        <p className="muted">
          <CopyAddress address={auth.me.address} /> isn't in ADMIN_WALLETS.{" "}
          <button className="link" onClick={auth.signOut}>
            Sign out
          </button>
        </p>
      </Card>
    );
  else
    body = (
      <>
        <nav className="tabs">
          {(["giveaways", "budget", "audit"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
              {t === "giveaways" ? "Giveaways" : t === "budget" ? "Budget" : "Audit log"}
            </button>
          ))}
        </nav>
        {tab === "giveaways" && <Giveaways />}
        {tab === "budget" && <Budget />}
        {tab === "audit" && <Audit />}
      </>
    );

  return (
    <main className="shell wide">
      <header className="topbar">
        <span className="brand">Giveaway admin</span>
        <span className="row">
          {auth.me?.address && (
            <>
              <CopyAddress address={auth.me.address} />
              <button className="link" onClick={auth.signOut}>
                Sign out
              </button>
            </>
          )}
        </span>
      </header>
      {body}
    </main>
  );
}

// ---------------------------------------------------------------------------------------------
// Giveaways

function toLocalInput(iso: string | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : undefined);

function Giveaways() {
  const [list, setList] = useState<Giveaway[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { giveaways } = await api<{ giveaways: Giveaway[] }>("/api/admin/giveaways");
    setList(giveaways);
    setSelected((s) => s ?? giveaways[0]?.id ?? null);
  }, []);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const current = list?.find((g) => g.id === selected) ?? null;

  return (
    <>
      <Card
        title="Giveaways"
        aside={
          <button className="primary" onClick={() => setCreating((c) => !c)}>
            {creating ? "Cancel" : "New giveaway"}
          </button>
        }
      >
        {creating && (
          <GiveawayForm
            onSaved={async (g) => {
              setCreating(false);
              setSelected(g.id);
              await load();
            }}
          />
        )}
        {list?.length === 0 && !creating && <p className="muted">No giveaways yet.</p>}
        <div className="pills">
          {list?.map((g) => (
            <button key={g.id} className={g.id === selected ? "pill active" : "pill"} onClick={() => setSelected(g.id)}>
              {g.name} <span className={`status s-${g.status}`}>{g.status}</span>
            </button>
          ))}
        </div>
        <ErrorNote error={error} />
      </Card>
      {current && <GiveawayDetail key={current.id} g={current} reload={load} />}
    </>
  );
}

function GiveawayForm({ g, onSaved }: { g?: Giveaway; onSaved: (g: Giveaway) => void }) {
  const [f, setF] = useState({
    name: g?.name ?? "",
    description: g?.description ?? "",
    purchaseWindowStart: toLocalInput(g?.purchaseWindowStart),
    purchaseWindowEnd: toLocalInput(g?.purchaseWindowEnd),
    entriesCloseAt: toLocalInput(g?.entriesCloseAt),
    baseEntries: String(g?.baseEntries ?? 1),
    maxBonusEntries: g?.maxBonusEntries === null || g?.maxBonusEntries === undefined ? "" : String(g.maxBonusEntries),
    numWinners: String(g?.numWinners ?? 1),
    unpricedBonusEntries: String(g?.unpricedBonusEntries ?? 0),
  });
  // New giveaways start with the pack giveaway's tiers: +2 / +5 / +10 for a $25 / $50 / $100 rip.
  const [tiers, setTiers] = useState<Tier[]>(
    g
      ? []
      : [
          { name: "$25 pack", minPriceUsdc: "25", bonusEntries: 2 },
          { name: "$50 pack", minPriceUsdc: "50", bonusEntries: 5 },
          { name: "$100 pack", minPriceUsdc: "100", bonusEntries: 10 },
        ],
  );
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const windowLocked = !!g && g.status !== "DRAFT";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body: Record<string, unknown> = {
      name: f.name,
      description: f.description || null,
      entriesCloseAt: fromLocalInput(f.entriesCloseAt),
      baseEntries: Number(f.baseEntries),
      maxBonusEntries: f.maxBonusEntries === "" ? null : Number(f.maxBonusEntries),
      numWinners: Number(f.numWinners),
      unpricedBonusEntries: Number(f.unpricedBonusEntries),
    };
    if (!windowLocked) {
      body.purchaseWindowStart = fromLocalInput(f.purchaseWindowStart);
      body.purchaseWindowEnd = fromLocalInput(f.purchaseWindowEnd);
    }
    try {
      const res = g
        ? await api(`/api/admin/giveaways/${g.id}`, { method: "PATCH", body })
        : await api("/api/admin/giveaways", { body: { ...body, tiers } });
      onSaved(res.giveaway);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <form className="form-grid" onSubmit={save}>
      <label>
        Name
        <input required value={f.name} onChange={set("name")} />
      </label>
      <label className="span2">
        Description (shown to entrants)
        <textarea rows={2} value={f.description} onChange={set("description")} />
      </label>
      <label>
        Pull window start
        <input type="datetime-local" required disabled={windowLocked} value={f.purchaseWindowStart} onChange={set("purchaseWindowStart")} />
      </label>
      <label>
        Pull window end
        <input type="datetime-local" required disabled={windowLocked} value={f.purchaseWindowEnd} onChange={set("purchaseWindowEnd")} />
      </label>
      <label>
        Entries close
        <input type="datetime-local" required value={f.entriesCloseAt} onChange={set("entriesCloseAt")} />
      </label>
      <label>
        Base entries (everyone)
        <input type="number" min={0} required value={f.baseEntries} onChange={set("baseEntries")} />
      </label>
      <label>
        Max bonus entries per wallet (blank = no cap)
        <input type="number" min={0} value={f.maxBonusEntries} onChange={set("maxBonusEntries")} />
      </label>
      <label>
        Bonus per unpriced pull (paid by card, SOL…)
        <input type="number" min={0} required value={f.unpricedBonusEntries} onChange={set("unpricedBonusEntries")} />
      </label>
      <label>
        Number of winners
        <input type="number" min={1} required value={f.numWinners} onChange={set("numWinners")} />
      </label>
      {windowLocked && <p className="muted span2">The pull window is locked once a giveaway leaves draft.</p>}
      {!g && (
        <div className="span2">
          <h3>Pack tiers</h3>
          <TierEditor tiers={tiers} onChange={setTiers} />
        </div>
      )}
      <div className="span2 row">
        <button className="primary">{g ? "Save changes" : "Create as draft"}</button>
      </div>
      <ErrorNote error={error} />
    </form>
  );
}

function TierEditor({ tiers, onChange }: { tiers: Tier[]; onChange: (t: Tier[]) => void }) {
  const update = (i: number, patch: Partial<Tier>) => onChange(tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <>
      <p className="muted">Each gacha pull gets the highest tier whose minimum price it reaches (USDC the wallet paid in that transaction, split across the cards in it). Pulls with no visible USDC price get the unpriced bonus.</p>
      <table className="grid">
        <thead>
          <tr>
            <th>Tier name</th>
            <th>Min price (USDC)</th>
            <th>Bonus entries per pull</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tiers.map((t, i) => (
            <tr key={i}>
              <td>
                <input value={t.name} onChange={(e) => update(i, { name: e.target.value })} />
              </td>
              <td>
                <input inputMode="decimal" value={t.minPriceUsdc} onChange={(e) => update(i, { minPriceUsdc: e.target.value })} />
              </td>
              <td>
                <input type="number" min={0} value={t.bonusEntries} onChange={(e) => update(i, { bonusEntries: Number(e.target.value) })} />
              </td>
              <td>
                <button type="button" className="link" onClick={() => onChange(tiers.filter((_, j) => j !== i))}>
                  remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="secondary" onClick={() => onChange([...tiers, { name: "", minPriceUsdc: "", bonusEntries: 1 }])}>
        Add tier
      </button>
    </>
  );
}

type EntryRow = {
  id: string;
  walletAddress: string;
  status: "ACTIVE" | "DISQUALIFIED";
  disqualifiedReason: string | null;
  manualAdjustment: number;
  adjustmentReason: string | null;
  createdAt: string;
  purchases: { id: string; chain: "solana" | "base"; txHash: string; cardId: string; fromAddress: string | null; qualifies: boolean; checks: Check[]; amountUsdc: string | null; timestamp: string | null; source: string }[];
  breakdown: { base: number; bonus: number; capped: boolean; adjustment: number; total: number; pulls: { key: string; tier: string | null; bonus: number }[] };
};
type Winner = {
  id: string;
  entryId: string;
  walletAddress: string;
  position: number;
  ripTxHash: string | null;
  transferTxHash: string | null;
  cardId: string | null;
  ripCostUsdc: string | null;
  fulfilledAt: string | null;
};
type Draw = { id: string; seed: string; snapshotHash: string; totalEntries: number; entrantCount: number; algorithm: string; drawnBy: string; createdAt: string; winners: Winner[] };

function GiveawayDetail({ g, reload }: { g: Giveaway; reload: () => Promise<void> }) {
  const [entries, setEntries] = useState<{ entries: EntryRow[]; totals: { entrants: number; buyers: number; totalEntries: number } } | null>(null);
  const [draw, setDraw] = useState<Draw | null>(null);
  const [editing, setEditing] = useState(false);
  const [tiers, setTiers] = useState<Tier[]>(g.tiers);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "buyers" | "nonbuyers" | "flagged" | "disqualified">("all");
  const [progress, setProgress] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [e, d] = await Promise.all([api(`/api/admin/giveaways/${g.id}/entries`), api(`/api/admin/giveaways/${g.id}/draw`)]);
    setEntries(e);
    setDraw(d.draw);
  }, [g.id]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function run(label: string, fn: () => Promise<unknown>, after: "load" | "both" = "load") {
    setBusy(label);
    setError(null);
    try {
      await fn();
      if (after === "both") await reload();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  const setStatus = (status: string) => run(status, () => api(`/api/admin/giveaways/${g.id}`, { method: "PATCH", body: { status } }), "both");

  async function rescanAll() {
    if (!entries) return;
    setBusy("rescan-all");
    setError(null);
    let failed = 0;
    for (const [i, e] of entries.entries.entries()) {
      setProgress(`Rescanning ${i + 1} / ${entries.entries.length}`);
      try {
        await api(`/api/admin/entries/${e.id}/rescan`, { body: {} });
      } catch {
        failed++;
      }
    }
    setProgress(failed ? `Done, ${failed} failed (retry those individually)` : "Rescan complete");
    setBusy(null);
    await load();
  }

  const locked = g.status === "DRAWN";
  const rows = (entries?.entries ?? []).filter((e) =>
    filter === "buyers"
      ? e.breakdown.bonus > 0
      : filter === "nonbuyers"
        ? e.breakdown.bonus === 0
        : filter === "flagged"
          ? e.purchases.some((p) => !p.qualifies)
          : filter === "disqualified"
            ? e.status === "DISQUALIFIED"
            : true,
  );

  return (
    <>
      <Card
        title={
          <>
            {g.name} <span className={`status s-${g.status}`}>{g.status}</span>
          </>
        }
        aside={
          <span className="row">
            {g.status === "DRAFT" && (
              <button className="primary" disabled={!!busy} onClick={() => setStatus("OPEN")}>
                Open entries
              </button>
            )}
            {g.status === "OPEN" && (
              <button className="secondary" disabled={!!busy} onClick={() => setStatus("CLOSED")}>
                Close entries
              </button>
            )}
            {g.status === "CLOSED" && (
              <button className="secondary" disabled={!!busy} onClick={() => setStatus("OPEN")}>
                Reopen
              </button>
            )}
            {!locked && (
              <button className="link" onClick={() => setEditing((v) => !v)}>
                {editing ? "Cancel edit" : "Edit"}
              </button>
            )}
            <a className="link" href={`/api/admin/giveaways/${g.id}/export`}>
              Export CSV
            </a>
          </span>
        }
      >
        {editing ? (
          <GiveawayForm
            g={g}
            onSaved={async () => {
              setEditing(false);
              await reload();
            }}
          />
        ) : (
          <dl className="facts">
            <div>
              <dt>Pull window</dt>
              <dd>
                {fmtDate(g.purchaseWindowStart)} – {fmtDate(g.purchaseWindowEnd)}
              </dd>
            </div>
            <div>
              <dt>Entries close</dt>
              <dd>{fmtDate(g.entriesCloseAt)}</dd>
            </div>
            <div>
              <dt>Base / unpriced pull / bonus cap</dt>
              <dd>
                {g.baseEntries} / +{g.unpricedBonusEntries} / {g.maxBonusEntries ?? "no cap"}
              </dd>
            </div>
            <div>
              <dt>Winners</dt>
              <dd>{g.numWinners}</dd>
            </div>
            <div>
              <dt>Entrants</dt>
              <dd>
                {entries?.totals.entrants ?? "…"} ({entries?.totals.buyers ?? "…"} with pulls)
              </dd>
            </div>
            <div>
              <dt>Total entries</dt>
              <dd>{entries?.totals.totalEntries ?? "…"}</dd>
            </div>
          </dl>
        )}
        <ErrorNote error={error} />
      </Card>

      <Card title="Pack tiers">
        {locked ? (
          <table className="grid">
            <tbody>
              {g.tiers.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>≥ ${t.minPriceUsdc}</td>
                  <td>+{t.bonusEntries} per pull</td>
                </tr>
              ))}
              <tr>
                <td>Unpriced pull</td>
                <td>—</td>
                <td>+{g.unpricedBonusEntries} per pull</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <>
            <TierEditor tiers={tiers} onChange={setTiers} />
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => run("tiers", () => api(`/api/admin/giveaways/${g.id}/tiers`, { method: "PUT", body: { tiers } }), "both")}
            >
              Save tiers
            </button>
            <p className="muted">Entry counts are recalculated from tiers immediately, including for existing entries.</p>
          </>
        )}
      </Card>

      <DrawPanel g={g} draw={draw} busy={busy} onDraw={() => run("draw", () => api(`/api/admin/giveaways/${g.id}/draw`, { body: {} }), "both")} reload={load} />

      <Card
        title="Entries"
        aside={
          <span className="row">
            <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
              <option value="all">All</option>
              <option value="buyers">Has pulls</option>
              <option value="nonbuyers">No pulls</option>
              <option value="flagged">Has failed checks</option>
              <option value="disqualified">Disqualified</option>
            </select>
            {!locked && (
              <button className="secondary" disabled={!!busy} onClick={rescanAll} title="Look for new pulls for every entrant before drawing">
                Rescan all
              </button>
            )}
          </span>
        }
      >
        {progress && <p className="muted">{progress}</p>}
        {!entries ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="muted">No entries.</p>
        ) : (
          <table className="grid entries">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Entries</th>
                <th>Pulls</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <EntryRowView key={e.id} e={e} locked={locked} onChanged={load} />
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function EntryRowView({ e, locked, onChanged }: { e: EntryRow; locked: boolean; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adj, setAdj] = useState(String(e.manualAdjustment));
  const [reason, setReason] = useState("");
  const [tx, setTx] = useState("");
  const [txResult, setTxResult] = useState<{ stored: number; checks: Check[] | null } | null>(null);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const flagged = e.purchases.filter((p) => !p.qualifies).length;

  return (
    <>
      <tr className={e.status === "DISQUALIFIED" ? "dq" : ""}>
        <td>
          <ChainBadge chain={chainOf(e.walletAddress)} /> <CopyAddress address={e.walletAddress} />
        </td>
        <td>
          <strong>{e.breakdown.total}</strong>{" "}
          <span className="muted">
            ({e.breakdown.base}+{e.breakdown.bonus}
            {e.breakdown.adjustment ? `${e.breakdown.adjustment > 0 ? "+" : ""}${e.breakdown.adjustment}` : ""})
          </span>
        </td>
        <td>
          {e.purchases.length - flagged} qualifying
          {flagged > 0 && <span className="warn-text"> · {flagged} failed checks</span>}
        </td>
        <td>{e.status === "DISQUALIFIED" ? <span className="status s-DQ">DISQUALIFIED</span> : <span className="muted">active</span>}</td>
        <td>
          <button className="link" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Details"}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={5}>
            <p>
              Wallet (read-only): <CopyAddress address={e.walletAddress} full />{" "}
              <ExplorerLink address={e.walletAddress} />
            </p>
            {e.disqualifiedReason && <p className="error">Disqualified: {e.disqualifiedReason}</p>}
            {e.adjustmentReason && (
              <p className="muted">
                Adjustment {e.manualAdjustment}: {e.adjustmentReason}
              </p>
            )}
            {e.purchases.length === 0 && <p className="muted">No gacha pulls found.</p>}
            {e.purchases.map((p) => {
              const b = e.breakdown.pulls.find((x) => x.key === `${p.txHash}:${p.cardId}`);
              return (
                <div key={p.id} className="purchase-admin">
                  <div className="purchase-line">
                    <TxLink chain={p.chain} hash={p.txHash} />
                    <span className="muted" title={p.cardId}>card {shortAddress(p.cardId.split(":").pop()!)}</span>
                    <span>{p.amountUsdc ? `${p.amountUsdc} USDC` : "no USDC price"}</span>
                    <span>{fmtDate(p.timestamp)}</span>
                    <span>{p.qualifies ? `${b?.tier ?? "no tier"} +${b?.bonus ?? 0}` : "does not qualify"}</span>
                    <span className="muted">{p.source}</span>
                  </div>
                  <Checks checks={p.checks} />
                </div>
              );
            })}
            {!locked && (
              <div className="actions">
                <button className="secondary" disabled={busy} onClick={() => act(() => api(`/api/admin/entries/${e.id}/rescan`, { body: {} }))}>
                  Rescan pulls
                </button>
                <form
                  className="row"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    act(async () => {
                      setTxResult(await api(`/api/admin/entries/${e.id}/purchases`, { body: { txHash: tx.trim() } }));
                      setTx("");
                    });
                  }}
                >
                  <input value={tx} onChange={(ev) => setTx(ev.target.value)} placeholder="Add pull tx (signature or 0x hash)" spellCheck={false} />
                  <button className="secondary" disabled={busy}>
                    Add tx
                  </button>
                </form>
                {txResult && txResult.stored > 0 && <p className="ok">Added {txResult.stored} card(s).</p>}
                {txResult && txResult.stored === 0 && (
                  <>
                    <p className="error">Nothing new stored: no gacha card arrived in this wallet in that transaction, or it's already counted.</p>
                    <Checks checks={txResult.checks} />
                  </>
                )}
                <div className="row">
                  <input value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Reason (required, logged)" />
                  <input className="narrow" type="number" value={adj} onChange={(ev) => setAdj(ev.target.value)} title="Manual adjustment (+/- entries)" />
                  <button
                    className="secondary"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => act(() => api(`/api/admin/entries/${e.id}`, { method: "PATCH", body: { action: "adjust", manualAdjustment: Number(adj), reason } }))}
                  >
                    Set adjustment
                  </button>
                  {e.status === "ACTIVE" ? (
                    <button
                      className="danger"
                      disabled={busy || reason.trim().length < 3}
                      onClick={() => act(() => api(`/api/admin/entries/${e.id}`, { method: "PATCH", body: { action: "disqualify", reason } }))}
                    >
                      Disqualify
                    </button>
                  ) : (
                    <button
                      className="secondary"
                      disabled={busy || reason.trim().length < 3}
                      onClick={() => act(() => api(`/api/admin/entries/${e.id}`, { method: "PATCH", body: { action: "reinstate", reason } }))}
                    >
                      Reinstate
                    </button>
                  )}
                </div>
              </div>
            )}
            <ErrorNote error={error} />
          </td>
        </tr>
      )}
    </>
  );
}

function DrawPanel({
  g,
  draw,
  busy,
  onDraw,
  reload,
}: {
  g: Giveaway;
  draw: Draw | null;
  busy: string | null;
  onDraw: () => void;
  reload: () => Promise<void>;
}) {
  if (!draw) {
    const canDraw = g.status === "CLOSED" || (g.status === "OPEN" && new Date(g.entriesCloseAt) <= new Date());
    return (
      <Card title="Draw">
        <p className="muted">
          Draw {g.numWinners} {g.numWinners === 1 ? "winner" : "winners"}, weighted by entries. This can only be done once. Run “Rescan all” first so late
          pulls are counted.
        </p>
        <button
          className="primary"
          disabled={!canDraw || !!busy}
          onClick={() => {
            if (confirm(`Draw ${g.numWinners} winner(s) now? This can't be undone.`)) onDraw();
          }}
        >
          {busy === "draw" ? "Drawing…" : "Draw winners"}
        </button>
        {!canDraw && <p className="muted">Close entries first.</p>}
      </Card>
    );
  }
  return (
    <Card title="Winners">
      <dl className="facts">
        <div>
          <dt>Drawn</dt>
          <dd>
            {fmtDate(draw.createdAt)} by <CopyAddress address={draw.drawnBy} />
          </dd>
        </div>
        <div>
          <dt>Pool</dt>
          <dd>
            {draw.entrantCount} wallets, {draw.totalEntries} entries
          </dd>
        </div>
        <div className="span-all">
          <dt>Seed</dt>
          <dd>
            <code className="wrap">{draw.seed}</code>
          </dd>
        </div>
        <div className="span-all">
          <dt>Snapshot hash ({draw.algorithm})</dt>
          <dd>
            <code className="wrap">{draw.snapshotHash}</code>
          </dd>
        </div>
      </dl>
      <table className="grid">
        <thead>
          <tr>
            <th>#</th>
            <th>Winner wallet (prize destination)</th>
            <th>Prize</th>
          </tr>
        </thead>
        <tbody>
          {draw.winners.map((w) => (
            <WinnerRow key={w.id} w={w} onChanged={reload} />
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function WinnerRow({ w, onChanged }: { w: Winner; onChanged: () => Promise<void> }) {
  const [f, setF] = useState({ ripTxHash: "", transferTxHash: "", ripCostUsdc: "", cardId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <tr>
      <td>{w.position}</td>
      <td>
        <ChainBadge chain={chainOf(w.walletAddress)} /> <CopyAddress address={w.walletAddress} full />
      </td>
      <td>
        {w.fulfilledAt ? (
          <span>
            Sent {fmtDate(w.fulfilledAt)} · rip <TxLink hash={w.ripTxHash} /> · transfer <TxLink hash={w.transferTxHash} />
            {w.cardId && ` · card ${shortAddress(w.cardId.split(":").pop()!)}`} · {w.ripCostUsdc} USDC
          </span>
        ) : (
          <form
            className="fulfill"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api(`/api/admin/winners/${w.id}/fulfill`, {
                  body: { ripTxHash: f.ripTxHash.trim(), transferTxHash: f.transferTxHash.trim(), ripCostUsdc: f.ripCostUsdc.trim(), ...(f.cardId.trim() ? { cardId: f.cardId.trim() } : {}) },
                });
                await onChanged();
              } catch (err: any) {
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <input required placeholder="Rip (pack open) tx" value={f.ripTxHash} onChange={set("ripTxHash")} />
            <input required placeholder={chainOf(w.walletAddress) === "solana" ? "Transfer tx signature (Solana)" : "Transfer tx hash (Base)"} value={f.transferTxHash} onChange={set("transferTxHash")} />
            <input required className="narrow" placeholder="Cost USDC" inputMode="decimal" value={f.ripCostUsdc} onChange={set("ripCostUsdc")} />
            <input className="narrow" placeholder={chainOf(w.walletAddress) === "solana" ? "Card mint (opt.)" : "Token ID (opt.)"} value={f.cardId} onChange={set("cardId")} />
            <button className="primary" disabled={busy}>
              {busy ? "Verifying…" : "Mark sent"}
            </button>
            <ErrorNote error={error} />
            <p className="muted">We check on-chain that the transfer sent the card to the wallet on the left. Anything else is refused.</p>
          </form>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------------------------
// Budget and audit

function Budget() {
  const [data, setData] = useState<any>(null);
  const [f, setF] = useState({ amountUsdc: "", txHash: "", receivedAt: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => setData(await api("/api/admin/deposits")), []);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <Card title="Budget (USDC)">
        {data && (
          <div className="stats">
            <div>
              <span>Deposited</span>
              <strong>{data.budget.deposited}</strong>
            </div>
            <div>
              <span>Spent on prizes</span>
              <strong>{data.budget.spent}</strong>
            </div>
            <div>
              <span>Remaining</span>
              <strong>{data.budget.remaining}</strong>
            </div>
            <div>
              <span>Prizes not yet sent</span>
              <strong>{data.budget.unfulfilledWinners}</strong>
            </div>
          </div>
        )}
      </Card>
      <Card title="Record a partner deposit">
        <form
          className="form-grid"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await api("/api/admin/deposits", { body: { amountUsdc: f.amountUsdc, txHash: f.txHash.trim(), receivedAt: fromLocalInput(f.receivedAt), ...(f.note ? { note: f.note } : {}) } });
              setF({ amountUsdc: "", txHash: "", receivedAt: "", note: "" });
              await load();
            } catch (err: any) {
              setError(err.message);
            }
          }}
        >
          <label>
            Amount (USDC)
            <input required inputMode="decimal" value={f.amountUsdc} onChange={set("amountUsdc")} />
          </label>
          <label>
            Deposit tx (Solana signature or 0x hash)
            <input required value={f.txHash} onChange={set("txHash")} />
          </label>
          <label>
            Received at
            <input required type="datetime-local" value={f.receivedAt} onChange={set("receivedAt")} />
          </label>
          <label>
            Note
            <input value={f.note} onChange={set("note")} />
          </label>
          <div className="span2">
            <button className="primary">Record deposit</button>
          </div>
          <ErrorNote error={error} />
        </form>
        {data?.deposits.length > 0 && (
          <table className="grid">
            <thead>
              <tr>
                <th>Received</th>
                <th>Amount</th>
                <th>Tx</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {data.deposits.map((d: any) => (
                <tr key={d.id}>
                  <td>{fmtDate(d.receivedAt)}</td>
                  <td>{d.amountUsdc}</td>
                  <td>
                    <TxLink hash={d.txHash} />
                  </td>
                  <td>{d.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function Audit() {
  const [logs, setLogs] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api("/api/admin/audit").then((d) => setLogs(d.logs)).catch((e) => setError(e.message));
  }, []);
  return (
    <Card title="Audit log (latest 200)">
      <ErrorNote error={error} />
      {logs && (
        <table className="grid audit">
          <thead>
            <tr>
              <th>When</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Subject</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td>{fmtDate(l.createdAt)}</td>
                <td>
                  <CopyAddress address={l.actor} />
                </td>
                <td>
                  <code>{l.action}</code>
                </td>
                <td className="muted">{l.subjectType ? `${l.subjectType} ${l.subjectId?.slice(-6)}` : ""}</td>
                <td>
                  {l.details && (
                    <details>
                      <summary>view</summary>
                      <pre>{JSON.stringify(l.details, null, 2)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
