"use client";

import { useState, type ReactNode } from "react";
import { shortAddress, txUrl } from "@/lib/format";

export function CopyAddress({ address, full = false }: { address: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="addr">
      <code title={address}>{full ? address : shortAddress(address)}</code>
      <button
        type="button"
        className="link"
        onClick={() => {
          navigator.clipboard.writeText(address).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "copied" : "copy"}
      </button>
    </span>
  );
}

export function TxLink({ chainId, hash, label }: { chainId: number; hash: string | null | undefined; label?: string }) {
  if (!hash) return <span className="muted">—</span>;
  return (
    <a href={txUrl(chainId, hash)} target="_blank" rel="noreferrer">
      {label ?? `${hash.slice(0, 10)}…`}
    </a>
  );
}

export type Check = { id: string; label: string; passed: boolean; reason: string };

export function Checks({ checks }: { checks: Check[] | null | undefined }) {
  if (!checks?.length) return null;
  return (
    <ul className="checks">
      {checks.map((c) => (
        <li key={c.id} className={c.passed ? "pass" : "fail"}>
          <span className="mark">{c.passed ? "✓" : "✗"}</span>
          <span>
            <strong>{c.label}</strong>
            <br />
            <span className="muted">{c.reason}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? <p className="error">{error}</p> : null;
}

export function Card({ title, children, aside }: { title?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="card">
      {(title || aside) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
