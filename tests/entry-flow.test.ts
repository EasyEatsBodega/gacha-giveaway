import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { db } from "@/server/db";
import { POST as enter } from "@/app/api/entries/route";
import { GET as me } from "@/app/api/entries/me/route";
import { POST as addPull } from "@/app/api/entries/purchases/route";
import { POST as check } from "@/app/api/giveaway/check/route";
import { BUYER, HEAD_LAG, OTHER, blockAt } from "./fixtures/base-chain";
import { SOL_BUYER, SOL_MARKET, SOL_OTHER } from "./fixtures/solana-chain";
import { useFakeChains } from "./helpers/chain";
import { makeGiveaway } from "./helpers/factory";
import { req } from "./helpers/http";
import { signInAs } from "./helpers/session";

const enterAs = async (giveawayId: string) => enter(req("/api/entries", { method: "POST", body: { giveawayId } }), undefined);

describe("entering the giveaway", () => {
  it("requires sign-in", async () => {
    const g = await makeGiveaway();
    expect((await enterAs(g.id)).status).toBe(401);
  });

  it("gives a wallet with no pulls one entry, on either chain", async () => {
    useFakeChains();
    const g = await makeGiveaway();
    for (const wallet of [OTHER, SOL_OTHER]) {
      signInAs(wallet);
      const res = await enterAs(g.id);
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.walletAddress).toBe(wallet);
      expect(body.breakdown.total).toBe(1);
    }
    expect((await db.entry.findMany({ orderBy: { createdAt: "asc" } })).map((e) => e.chain)).toEqual(["base", "solana"]);
  });

  it("finds a Solana wallet's gacha pulls: priced pulls get tier bonuses, card-paid pulls get the unpriced bonus", async () => {
    const { solana } = useFakeChains();
    solana.pull({ usdc: "50", at: "2026-12-03T00:00:00Z" }); // Silver: +5
    solana.pull({ usdc: "100", at: "2026-12-04T00:00:00Z" }); // Gold: +12
    solana.pull({ at: "2026-12-05T00:00:00Z" }); // paid by card, no price on-chain: +2
    solana.pull({ from: SOL_MARKET, usdc: "100", at: "2026-12-06T00:00:00Z" }); // bought on a marketplace: ignored
    solana.pull({ usdc: "100", at: "2026-12-25T00:00:00Z" }); // after the window: not scanned
    solana.noise(SOL_BUYER, "2026-12-07T00:00:00Z");
    const g = await makeGiveaway({ unpricedBonusEntries: 2 });
    signInAs(SOL_BUYER);
    const body = await (await enterAs(g.id)).json();
    expect(body.breakdown.total).toBe(1 + 5 + 12 + 2);
    expect(body.purchases).toHaveLength(3);
    expect(body.breakdown.pulls.map((p: { tier: string }) => p.tier)).toEqual(["Silver", "Gold", "Unpriced pull"]);
  });

  it("finds a Base wallet's gacha pulls", async () => {
    const { base } = useFakeChains();
    base.pull({ usdc: "25" }); // Bronze: +2
    base.pull(); // paid in another token, no USD price: unpriced +1
    base.pull({ gacha: OTHER, usdc: "100" }); // not Collector Crypt's gacha
    base.pull({ usdc: "50", deliver: false }); // card not delivered yet
    const g = await makeGiveaway();
    signInAs(BUYER);
    const body = await (await enterAs(g.id)).json();
    expect(body.breakdown.total).toBe(4);
  });

  it("rejects any request body that names a wallet", async () => {
    useFakeChains();
    const g = await makeGiveaway();
    signInAs(BUYER);
    for (const key of ["walletAddress", "address", "recipient", "wallet"]) {
      const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id, [key]: OTHER } }), undefined);
      expect(res.status).toBe(400);
    }
    expect(await db.entry.count()).toBe(0);
  });

  it("is idempotent: one entry per wallet per giveaway", async () => {
    useFakeChains();
    const g = await makeGiveaway();
    signInAs(SOL_BUYER);
    expect([(await enterAs(g.id)).status, (await enterAs(g.id)).status]).toEqual([201, 200]);
    expect(await db.entry.count()).toBe(1);
  });

  it("refuses entries once closed", async () => {
    useFakeChains();
    const g = await makeGiveaway({ entriesCloseAt: new Date("2020-01-01T00:00:00Z") });
    signInAs(BUYER);
    expect((await enterAs(g.id)).status).toBe(409);
  });

  it("Base: only scans new blocks on repeat checks", async () => {
    const { base } = useFakeChains();
    const g = await makeGiveaway({ purchaseWindowEnd: new Date("2099-01-01T00:00:00Z") });
    base.head = blockAt("2026-12-05T00:00:00Z");
    signInAs(BUYER);
    await enterAs(g.id);
    base.pull({ usdc: "25", at: "2026-12-06T00:00:00Z" });
    base.head = blockAt("2026-12-07T00:00:00Z");
    base.getLogsCalls = [];
    const mine = await me(req(`/api/entries/me?giveawayId=${g.id}`), undefined);
    expect((await mine.json()).breakdown.total).toBe(1); // GET doesn't scan
    expect((await (await enterAs(g.id)).json()).breakdown.total).toBe(3);
    expect(base.getLogsCalls[0]!.fromBlock).toBe(blockAt("2026-12-05T00:00:00Z") - HEAD_LAG + 1n);
  });

  it("Solana: only reads new signatures on repeat checks", async () => {
    const { solana } = useFakeChains();
    const g = await makeGiveaway({ purchaseWindowEnd: new Date("2099-01-01T00:00:00Z") });
    solana.pull({ usdc: "25", at: "2026-12-02T00:00:00Z" });
    signInAs(SOL_BUYER);
    expect((await (await enterAs(g.id)).json()).breakdown.total).toBe(3);
    const cursor = (await db.walletScan.findFirst())!.cursor;
    solana.pull({ usdc: "50", at: "2026-12-08T00:00:00Z" });
    expect((await (await enterAs(g.id)).json()).breakdown.total).toBe(8);
    expect((await db.walletScan.findFirst())!.cursor).not.toBe(cursor);
    expect(await db.purchase.count()).toBe(2);
  });
});

describe("pulls count once and only for their owner", () => {
  it("a pasted pull already found by the scan is stored once", async () => {
    const { solana } = useFakeChains();
    const { signature } = solana.pull({ usdc: "50" });
    const g = await makeGiveaway();
    signInAs(SOL_BUYER);
    await enterAs(g.id);
    const res = await addPull(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: signature } }), undefined);
    const body = await res.json();
    expect(body.stored).toBe(0);
    expect(body.breakdown.total).toBe(6);
    expect(await db.purchase.count()).toBe(1);
  });

  it("a pull the scan missed can be pasted", async () => {
    const { base } = useFakeChains();
    const g = await makeGiveaway();
    signInAs(BUYER);
    await enterAs(g.id);
    const tx = base.pull({ usdc: "100" });
    const res = await addPull(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: tx.hash } }), undefined);
    const body = await res.json();
    expect(body.stored).toBe(1);
    expect(body.breakdown.total).toBe(13);
  });

  it("someone else's pull can't be claimed, or used to block the real owner", async () => {
    const { solana } = useFakeChains();
    const { signature } = solana.pull({ to: SOL_BUYER, usdc: "100" });
    const g = await makeGiveaway();
    signInAs(SOL_OTHER);
    const body = await (await addPull(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: signature } }), undefined)).json();
    expect(body.stored).toBe(0);
    expect(body.breakdown.total).toBe(1);
    expect(await db.purchase.count()).toBe(0);

    signInAs(SOL_BUYER);
    expect((await (await enterAs(g.id)).json()).breakdown.total).toBe(13);
  });

  it("refuses a transaction from the other chain", async () => {
    const { base } = useFakeChains();
    const g = await makeGiveaway();
    signInAs(SOL_BUYER);
    const tx = base.pull();
    const res = await addPull(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: tx.hash } }), undefined);
    expect(res.status).toBe(400);
  });
});

describe("public wallet check", () => {
  it("previews entries for a pasted EVM wallet without entering it", async () => {
    const { base } = useFakeChains();
    base.pull({ usdc: "25" });
    const g = await makeGiveaway();
    const res = await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address: BUYER.toLowerCase() } }), undefined);
    const body = await res.json();
    expect(body).toMatchObject({ address: getAddress(BUYER), chain: "base", entered: false });
    expect(body.breakdown.total).toBe(3);
    expect(await db.entry.count()).toBe(0);
  });

  it("previews a pasted Solana wallet", async () => {
    const { solana } = useFakeChains();
    solana.pull();
    const g = await makeGiveaway();
    const body = await (await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address: ` ${SOL_BUYER} ` } }), undefined)).json();
    expect(body).toMatchObject({ address: SOL_BUYER, chain: "solana" });
    expect(body.breakdown.total).toBe(2);
  });

  it("reports a busy wallet instead of failing", async () => {
    const { solana } = useFakeChains({ maxSignaturesPerScan: 1000 });
    for (let i = 0; i < 1001; i++) solana.noise(SOL_BUYER, new Date(Date.parse("2026-12-02T00:00:00Z") + i * 1000).toISOString());
    const g = await makeGiveaway();
    const body = await (await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address: SOL_BUYER } }), undefined)).json();
    expect(body.scanError).toMatch(/Paste the pull transaction/);
    expect(body.breakdown.total).toBe(1);
  });

  it("rejects a malformed address", async () => {
    const g = await makeGiveaway();
    for (const address of ["0x123", "hello", "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"]) {
      const res = await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address } }), undefined);
      expect(res.status).toBe(400);
    }
  });
});
