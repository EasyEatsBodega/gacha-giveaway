import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { db } from "@/server/db";
import { POST as enter } from "@/app/api/entries/route";
import { GET as me } from "@/app/api/entries/me/route";
import { POST as addPurchase } from "@/app/api/entries/purchases/route";
import { POST as check } from "@/app/api/giveaway/check/route";
import { BUYER, OTHER, blockAt } from "./fixtures/base-chain";
import { useFakeChain } from "./helpers/chain";
import { makeGiveaway } from "./helpers/factory";
import { req } from "./helpers/http";
import { signInAs } from "./helpers/session";

describe("entering the giveaway", () => {
  it("requires sign-in", async () => {
    const g = await makeGiveaway();
    const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    expect(res.status).toBe(401);
  });

  it("gives a non-buyer one entry", async () => {
    useFakeChain();
    const g = await makeGiveaway();
    signInAs(OTHER);
    const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.walletAddress).toBe(OTHER);
    expect(body.breakdown.total).toBe(1);
  });

  it("finds a buyer's purchases and adds tier bonus entries", async () => {
    const { chain } = useFakeChain();
    chain.purchase({ usdc: "50" }); // Silver: +5
    chain.purchase({ usdc: "100", at: "2026-12-15T00:00:00Z" }); // Gold: +12
    chain.purchase({ usdc: "100", at: "2026-12-25T00:00:00Z" }); // outside window: 0
    const g = await makeGiveaway();
    signInAs(BUYER);
    const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    const body = await res.json();
    expect(body.breakdown.total).toBe(18);
    expect(body.purchases).toHaveLength(3);
  });

  it("rejects any request body that names a wallet", async () => {
    useFakeChain();
    const g = await makeGiveaway();
    signInAs(BUYER);
    for (const key of ["walletAddress", "address", "recipient", "wallet"]) {
      const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id, [key]: OTHER } }), undefined);
      expect(res.status).toBe(400);
    }
    expect(await db.entry.count()).toBe(0);
  });

  it("is idempotent: one entry per wallet per giveaway", async () => {
    useFakeChain();
    const g = await makeGiveaway();
    signInAs(BUYER);
    const first = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    const second = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(await db.entry.count()).toBe(1);
  });

  it("refuses entries once closed", async () => {
    useFakeChain();
    const g = await makeGiveaway({ entriesCloseAt: new Date("2020-01-01T00:00:00Z") });
    signInAs(BUYER);
    const res = await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    expect(res.status).toBe(409);
  });

  it("only scans new blocks on repeat checks", async () => {
    const { chain } = useFakeChain();
    const g = await makeGiveaway({ purchaseWindowEnd: new Date("2099-01-01T00:00:00Z") });
    chain.head = blockAt("2026-12-05T00:00:00Z");
    signInAs(BUYER);
    await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    chain.purchase({ usdc: "25", at: "2026-12-06T00:00:00Z" });
    chain.head = blockAt("2026-12-07T00:00:00Z");
    chain.getLogsCalls = [];
    const res = await me(req(`/api/entries/me?giveawayId=${g.id}`), undefined);
    expect((await res.json()).breakdown.total).toBe(1); // GET doesn't scan
    const again = await (await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined)).json();
    expect(again.breakdown.total).toBe(3);
    expect(chain.getLogsCalls[0]!.fromBlock).toBe(blockAt("2026-12-05T00:00:00Z") + 1n);
  });
});

describe("purchases count once", () => {
  it("a duplicate purchase tx is stored once and counted once", async () => {
    const { chain } = useFakeChain();
    const tx = chain.purchase({ usdc: "50" });
    const g = await makeGiveaway();
    signInAs(BUYER);
    await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined);
    const res = await addPurchase(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: tx.hash } }), undefined);
    expect((await res.json()).breakdown.total).toBe(6);
    expect(await db.purchase.count({ where: { txHash: tx.hash.toLowerCase() } })).toBe(1);
  });

  it("someone else's purchase can't be claimed, or used to block the real buyer", async () => {
    const { chain } = useFakeChain();
    const tx = chain.purchase({ usdc: "100" }); // BUYER's purchase
    const g = await makeGiveaway();
    signInAs(OTHER);
    const res = await addPurchase(req("/api/entries/purchases", { method: "POST", body: { giveawayId: g.id, txHash: tx.hash } }), undefined);
    const body = await res.json();
    expect(body.stored).toBe(false);
    expect(body.breakdown.total).toBe(1);
    expect(await db.purchase.count()).toBe(0);

    signInAs(BUYER);
    const mine = await (await enter(req("/api/entries", { method: "POST", body: { giveawayId: g.id } }), undefined)).json();
    expect(mine.breakdown.total).toBe(13);
  });
});

describe("public wallet check", () => {
  it("previews entries for a pasted wallet without entering it", async () => {
    const { chain } = useFakeChain();
    chain.purchase({ usdc: "25" });
    const g = await makeGiveaway();
    const res = await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address: BUYER.toLowerCase() } }), undefined);
    const body = await res.json();
    expect(body.address).toBe(getAddress(BUYER));
    expect(body.breakdown.total).toBe(3);
    expect(body.entered).toBe(false);
    expect(await db.entry.count()).toBe(0);
  });

  it("rejects a malformed address", async () => {
    const g = await makeGiveaway();
    const res = await check(req("/api/giveaway/check", { method: "POST", body: { giveawayId: g.id, address: "0x123" } }), undefined);
    expect(res.status).toBe(400);
  });
});
