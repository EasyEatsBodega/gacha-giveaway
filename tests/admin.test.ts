import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { db } from "@/server/db";
import * as giveaways from "@/app/api/admin/giveaways/route";
import * as giveaway from "@/app/api/admin/giveaways/[id]/route";
import * as tiers from "@/app/api/admin/giveaways/[id]/tiers/route";
import * as entriesList from "@/app/api/admin/giveaways/[id]/entries/route";
import * as draw from "@/app/api/admin/giveaways/[id]/draw/route";
import * as exportCsv from "@/app/api/admin/giveaways/[id]/export/route";
import * as entry from "@/app/api/admin/entries/[id]/route";
import * as rescan from "@/app/api/admin/entries/[id]/rescan/route";
import * as entryPurchases from "@/app/api/admin/entries/[id]/purchases/route";
import * as fulfill from "@/app/api/admin/winners/[id]/fulfill/route";
import * as deposits from "@/app/api/admin/deposits/route";
import * as auditLog from "@/app/api/admin/audit/route";
import { POST as enter } from "@/app/api/entries/route";
import { BUYER, OTHER, TREASURY, nft721 } from "./fixtures/base-chain";
import { SOL_BUYER, SOL_MARKET, SOL_OTHER } from "./fixtures/solana-chain";
import { useFakeChains } from "./helpers/chain";
import { makeGiveaway } from "./helpers/factory";
import { params, req } from "./helpers/http";
import { signInAs } from "./helpers/session";
import { ADMIN } from "./test-env";

type H = (r: Request, c: never) => Promise<Response>;
const ALL: [string, Record<string, unknown>][] = [
  ["giveaways", giveaways], ["giveaways/[id]", giveaway], ["giveaways/[id]/tiers", tiers],
  ["giveaways/[id]/entries", entriesList], ["giveaways/[id]/draw", draw], ["giveaways/[id]/export", exportCsv],
  ["entries/[id]", entry], ["entries/[id]/rescan", rescan], ["entries/[id]/purchases", entryPurchases],
  ["winners/[id]/fulfill", fulfill], ["deposits", deposits], ["audit", auditLog],
];

describe("admin access control", () => {
  it("covers every admin route file", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f === "route.ts") found.push(path.relative("src/app/api/admin", dir));
      }
    };
    walk("src/app/api/admin");
    expect(found.sort()).toEqual(ALL.map(([n]) => n).sort());
  });

  for (const [name, mod] of ALL) {
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
      const handler = mod[method] as H | undefined;
      if (!handler) continue;
      it(`${method} ${name}: 401 signed out, 403 for non-admins`, async () => {
        const body = method === "GET" ? undefined : { anything: 1 };
        signInAs(null);
        expect((await handler(req(`/api/admin/${name}`, { method, body }), params({ id: "x" }) as never)).status).toBe(401);
        signInAs(BUYER);
        expect((await handler(req(`/api/admin/${name}`, { method, body }), params({ id: "x" }) as never)).status).toBe(403);
      });
    }
  }
});

async function enterAs(wallet: string, giveawayId: string) {
  signInAs(wallet);
  await enter(req("/api/entries", { method: "POST", body: { giveawayId } }), undefined);
}

describe("admin giveaway lifecycle", () => {
  it("creates a giveaway with tiers, opens it, and refuses an invalid transition", async () => {
    signInAs(ADMIN);
    const res = await giveaways.POST(
      req("/api/admin/giveaways", {
        method: "POST",
        body: {
          name: "Test", purchaseWindowStart: "2026-12-01T00:00:00Z", purchaseWindowEnd: "2026-12-20T00:00:00Z",
          entriesCloseAt: "2099-01-01T00:00:00Z", numWinners: 2,
          tiers: [{ name: "Starter", minPriceUsdc: "10", bonusEntries: 1 }],
        },
      }),
      undefined,
    );
    expect(res.status).toBe(201);
    const { giveaway: g } = await res.json();
    expect(g.status).toBe("DRAFT");
    const open = await giveaway.PATCH(req("", { method: "PATCH", body: { status: "OPEN" } }), params({ id: g.id }));
    expect((await open.json()).giveaway.status).toBe("OPEN");
    const back = await giveaway.PATCH(req("", { method: "PATCH", body: { status: "DRAFT" } }), params({ id: g.id }));
    expect(back.status).toBe(409);
    const moveWindow = await giveaway.PATCH(req("", { method: "PATCH", body: { purchaseWindowStart: "2026-11-01T00:00:00Z" } }), params({ id: g.id }));
    expect(moveWindow.status).toBe(409);
    expect(await db.auditLog.count({ where: { subjectId: g.id } })).toBe(2);
  });

  it("tier changes apply to entry counts", async () => {
    const { base } = useFakeChains();
    base.pull({ usdc: "50" });
    const g = await makeGiveaway();
    await enterAs(BUYER, g.id);
    signInAs(ADMIN);
    await tiers.PUT(req("", { method: "PUT", body: { tiers: [{ name: "Any", minPriceUsdc: "1", bonusEntries: 100 }] } }), params({ id: g.id }));
    const list = await (await entriesList.GET(req(""), params({ id: g.id }))).json();
    expect(list.entries[0].breakdown.total).toBe(101);
  });

  it("disqualify and adjust require a reason and change the count", async () => {
    useFakeChains();
    const g = await makeGiveaway();
    await enterAs(OTHER, g.id);
    const e = await db.entry.findFirstOrThrow();
    signInAs(ADMIN);
    expect((await entry.PATCH(req("", { method: "PATCH", body: { action: "disqualify" } }), params({ id: e.id }))).status).toBe(400);
    await entry.PATCH(req("", { method: "PATCH", body: { action: "adjust", manualAdjustment: 4, reason: "smart wallet purchase 0xabc" } }), params({ id: e.id }));
    let list = await (await entriesList.GET(req(""), params({ id: g.id }))).json();
    expect(list.entries[0].breakdown.total).toBe(5);
    await entry.PATCH(req("", { method: "PATCH", body: { action: "disqualify", reason: "sybil" } }), params({ id: e.id }));
    list = await (await entriesList.GET(req(""), params({ id: g.id }))).json();
    expect(list.entries[0].breakdown.total).toBe(0);
  });
});

describe("draw", () => {
  it("refuses while entries are open, then draws once and locks the giveaway", async () => {
    const { base } = useFakeChains();
    base.pull({ usdc: "100" });
    const g = await makeGiveaway({ numWinners: 2 });
    await enterAs(BUYER, g.id);
    await enterAs(SOL_OTHER, g.id);
    signInAs(ADMIN);
    expect((await draw.POST(req("", { method: "POST" }), params({ id: g.id }))).status).toBe(409);
    await giveaway.PATCH(req("", { method: "PATCH", body: { status: "CLOSED" } }), params({ id: g.id }));
    const res = await draw.POST(req("", { method: "POST" }), params({ id: g.id }));
    expect(res.status).toBe(201);
    const { draw: d } = await res.json();
    expect(d.winners.map((w: { walletAddress: string }) => w.walletAddress).sort()).toEqual([BUYER, SOL_OTHER].sort());
    expect(d.totalEntries).toBe(14);
    expect(d.seed).toMatch(/^0x[0-9a-f]{64}$/);
    expect((await draw.POST(req("", { method: "POST" }), params({ id: g.id }))).status).toBe(409);
    expect((await entry.PATCH(req("", { method: "PATCH", body: { action: "disqualify", reason: "late" } }), params({ id: d.winners[0].entryId }))).status).toBe(409);
  });

  it("excludes disqualified entries", async () => {
    useFakeChains();
    const g = await makeGiveaway({ numWinners: 5 });
    await enterAs(BUYER, g.id);
    await enterAs(OTHER, g.id);
    signInAs(ADMIN);
    const e = await db.entry.findFirstOrThrow({ where: { walletAddress: OTHER } });
    await entry.PATCH(req("", { method: "PATCH", body: { action: "disqualify", reason: "duplicate person" } }), params({ id: e.id }));
    await giveaway.PATCH(req("", { method: "PATCH", body: { status: "CLOSED" } }), params({ id: g.id }));
    const { draw: d } = await (await draw.POST(req("", { method: "POST" }), params({ id: g.id }))).json();
    expect(d.winners.map((w: { walletAddress: string }) => w.walletAddress)).toEqual([BUYER]);
  });
});

describe("prize fulfilment", () => {
  async function drawnWinner(wallet: string = BUYER) {
    const fake = useFakeChains();
    const g = await makeGiveaway();
    await enterAs(wallet, g.id);
    signInAs(ADMIN);
    await giveaway.PATCH(req("", { method: "PATCH", body: { status: "CLOSED" } }), params({ id: g.id }));
    const { draw: d } = await (await draw.POST(req("", { method: "POST" }), params({ id: g.id }))).json();
    return { ...fake, winner: d.winners[0], g };
  }

  it("refuses when the NFT went to a different wallet, and logs the attempt", async () => {
    const { base: chain, winner } = await drawnWinner();
    const rip = chain.add({ from: TREASURY });
    const bad = chain.add({ from: TREASURY, logs: [nft721(TREASURY, OTHER, 9n)] });
    const res = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: rip.hash, transferTxHash: bad.hash, ripCostUsdc: "50" } }),
      params({ id: winner.id }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/not the winner's wallet/);
    expect((await db.winner.findUniqueOrThrow({ where: { id: winner.id } })).fulfilledAt).toBeNull();
    expect(await db.auditLog.count({ where: { action: "winner.fulfill_refused" } })).toBe(1);
  });

  it("rejects a body that tries to set a recipient", async () => {
    const { base: chain, winner } = await drawnWinner();
    const t = chain.add({ from: TREASURY, logs: [nft721(TREASURY, OTHER, 9n)] });
    const res = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: t.hash, transferTxHash: t.hash, ripCostUsdc: "50", walletAddress: OTHER } }),
      params({ id: winner.id }),
    );
    expect(res.status).toBe(400);
  });

  it("accepts a correct transfer, records cost, and updates the budget and export", async () => {
    const { base: chain, winner, g } = await drawnWinner();
    await deposits.POST(req("", { method: "POST", body: { amountUsdc: "500", txHash: `0x${"aa".repeat(32)}`, receivedAt: "2026-12-01T00:00:00Z" } }), undefined);
    const rip = chain.add({ from: TREASURY });
    const ok = chain.add({ from: TREASURY, logs: [nft721(TREASURY, BUYER, 77n)] });
    const res = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: rip.hash, transferTxHash: ok.hash, ripCostUsdc: "48.5" } }),
      params({ id: winner.id }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).winner.cardId).toMatch(/:77$/);
    const budget = await (await deposits.GET(req(""), undefined)).json();
    expect(budget.budget).toMatchObject({ deposited: "500.00", spent: "48.50", remaining: "451.50", unfulfilledWinners: 0 });
    const csv = await (await exportCsv.GET(req(""), params({ id: g.id }))).text();
    expect(csv).toContain(ok.hash.toLowerCase());
    expect(csv).toContain(BUYER);
    // Can't fulfil twice.
    const again = await fulfill.POST(req("", { method: "POST", body: { ripTxHash: rip.hash, transferTxHash: ok.hash, ripCostUsdc: "1" } }), params({ id: winner.id }));
    expect(again.status).toBe(409);
  });

  it("Solana: verifies delivery of the card to the winner's Solana wallet", async () => {
    const { solana, winner } = await drawnWinner(SOL_BUYER);
    const rip = solana.pull({ to: SOL_MARKET, usdc: "50" }); // we rip a pack into our own wallet
    const wrong = solana.pull({ from: SOL_MARKET, to: SOL_OTHER });
    const bad = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: rip.signature, transferTxHash: wrong.signature, ripCostUsdc: "50" } }),
      params({ id: winner.id }),
    );
    expect(bad.status).toBe(422);
    const right = solana.pull({ from: SOL_MARKET, to: SOL_BUYER });
    const res = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: rip.signature, transferTxHash: right.signature, ripCostUsdc: "50" } }),
      params({ id: winner.id }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).winner).toMatchObject({ cardId: right.mint, transferTxHash: right.signature });
  });

  it("refuses a transfer on the wrong chain for the winner", async () => {
    const { base, winner } = await drawnWinner(SOL_BUYER);
    const t = base.add({ from: TREASURY, logs: [nft721(TREASURY, BUYER, 1n)] });
    const res = await fulfill.POST(
      req("", { method: "POST", body: { ripTxHash: t.hash, transferTxHash: t.hash, ripCostUsdc: "50" } }),
      params({ id: winner.id }),
    );
    expect([400, 422]).toContain(res.status);
  });
});
