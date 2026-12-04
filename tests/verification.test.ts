import { describe, expect, it } from "vitest";
import { getAddress, zeroAddress } from "viem";
import { useFakeChains } from "./helpers/chain";
import { BUYER, HEAD_LAG, OTHER, TREASURY, blockAt, nft721, revealLog, txHash, usdcTransfer } from "./fixtures/base-chain";
import { SOL_BUYER, SOL_MARKET, SOL_OTHER, solSig } from "./fixtures/solana-chain";
import { BASE_GACHA, NFT, SOL_GACHA } from "./test-env";
import type { Check } from "@/server/verification/types";

const window = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-20T00:00:00Z") };
const byId = (checks: Check[], id: string) => checks.find((c) => c.id === id)!;
const GACHA = getAddress(BASE_GACHA);

describe("Solana pull verifier", () => {
  it("records a card sent by the gacha, with the USDC paid", async () => {
    const { solana, services } = useFakeChains();
    const { signature, mint } = solana.pull({ usdc: "50" });
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_BUYER, window });
    expect(r.pulls).toHaveLength(1);
    const p = r.pulls[0]!;
    expect(p).toMatchObject({ chain: "solana", cardId: mint, fromAddress: SOL_GACHA, qualifies: true, amountUsdc: "50" });
    expect(p.checks.map((c) => [c.id, c.passed])).toEqual([["tx_success", true], ["received", true], ["from_gacha", true], ["in_window", true]]);
  });

  it("qualifies a card-paid pull with no visible price", async () => {
    const { solana, services } = useFakeChains();
    const { signature } = solana.pull();
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_BUYER, window });
    expect(r.pulls[0]).toMatchObject({ qualifies: true, amountUsdc: null });
  });

  it("accepts a card minted in a transaction the gacha signed", async () => {
    const { solana, services } = useFakeChains();
    const { signature } = solana.pull({ minted: true });
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_BUYER, window });
    expect(r.pulls[0]!.fromAddress).toBeNull();
    expect(byId(r.pulls[0]!.checks, "from_gacha")).toMatchObject({ passed: true, reason: expect.stringMatching(/signed by gacha/) });
  });

  it("refuses a card bought on a marketplace or sent by a friend", async () => {
    const { solana, services } = useFakeChains();
    const { signature } = solana.pull({ from: SOL_MARKET, usdc: "80" });
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_BUYER, window });
    expect(r.pulls[0]!.qualifies).toBe(false);
    expect(byId(r.pulls[0]!.checks, "from_gacha").reason).toMatch(/not a Collector Crypt gacha address/);
  });

  it("does not let another wallet claim someone else's pull", async () => {
    const { solana, services } = useFakeChains();
    const { signature } = solana.pull({ to: SOL_BUYER });
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_OTHER, window });
    expect(r.pulls).toEqual([]);
    expect(byId(r.checks, "received").passed).toBe(false);
  });

  it("fails failed, unknown and out-of-window transactions", async () => {
    const { solana, services } = useFakeChains();
    const v = services.solana!.verifier;
    const failed = solana.pull({ err: { InstructionError: [0, "Custom"] } });
    expect((await v.verifyTx({ txHash: failed.signature, wallet: SOL_BUYER, window })).pulls[0]!.qualifies).toBe(false);
    const missing = await v.verifyTx({ txHash: solSig(), wallet: SOL_BUYER, window });
    expect(byId(missing.checks, "tx_success").reason).toMatch(/not found/);
    const late = solana.pull({ at: "2026-12-25T00:00:00Z" });
    const r = await v.verifyTx({ txHash: late.signature, wallet: SOL_BUYER, window });
    expect(byId(r.pulls[0]!.checks, "in_window")).toMatchObject({ passed: false, reason: expect.stringMatching(/outside/) });
  });

  it("splits the USDC paid across a multi-card pull", async () => {
    const { solana, services } = useFakeChains();
    const mints = ["A", "B"].map((_, i) => `Card${i}`.padEnd(44, "1"));
    const { signature } = solana.add({
      signers: [SOL_BUYER, SOL_GACHA],
      accounts: [],
      at: "2026-12-05T00:00:00Z",
      balances: [
        ...mints.flatMap((m) => [
          { owner: SOL_BUYER, mint: m, decimals: 0, pre: 0n, post: 1n },
          { owner: SOL_GACHA, mint: m, decimals: 0, pre: 1n, post: 0n },
        ]),
        { owner: SOL_BUYER, mint: (await import("./test-env")).SOL_USDC, decimals: 6, pre: 200_000_000n, post: 100_000_000n },
      ],
    });
    const r = await services.solana!.verifier.verifyTx({ txHash: signature, wallet: SOL_BUYER, window });
    expect(r.pulls.map((p) => p.amountUsdc)).toEqual(["50", "50"]);
  });
});

describe("Solana scanner", () => {
  it("pages back to the window start, skips errors and after-window txs, and resumes from its cursor", async () => {
    const { solana, services } = useFakeChains();
    const scanner = services.solana!.scanner;
    solana.pull({ at: "2026-11-20T00:00:00Z" }); // before the window
    const a = solana.pull({ at: "2026-12-02T00:00:00Z" });
    solana.noise(SOL_BUYER, "2026-12-03T00:00:00Z");
    solana.pull({ at: "2026-12-04T00:00:00Z", err: { x: 1 } });
    solana.pull({ at: "2026-12-25T00:00:00Z" }); // after the window

    const first = await scanner.scan({ wallet: SOL_BUYER, window, cursor: null });
    expect(first.txHashes).toContain(a.signature);
    expect(first.txHashes).toHaveLength(2); // the pull + the noise tx (verification filters it)
    expect(first.cursor).toBeTruthy();

    const b = solana.pull({ at: "2026-12-26T00:00:00Z" });
    const second = await scanner.scan({ wallet: SOL_BUYER, window: { ...window, end: new Date("2026-12-31T00:00:00Z") }, cursor: first.cursor });
    expect(second.txHashes).toEqual([b.signature]);
  });

  it("gives up on very busy wallets with a clear error", async () => {
    const { solana, services } = useFakeChains({ maxSignaturesPerScan: 1000 });
    for (let i = 0; i < 1001; i++) solana.noise(SOL_BUYER, new Date(Date.parse("2026-12-02T00:00:00Z") + i * 1000).toISOString());
    await expect(services.solana!.scanner.scan({ wallet: SOL_BUYER, window, cursor: null })).rejects.toThrow(/Paste the pull transaction/);
  });
});

describe("Base pull verifier", () => {
  it("counts a purchase once its card is delivered, with the USDC price", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ usdc: "50", tokenId: 7n });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window });
    expect(r.pulls).toHaveLength(1);
    const p = r.pulls[0]!;
    expect(p).toMatchObject({ chain: "base", txHash: tx.hash.toLowerCase(), cardId: `${getAddress(NFT)}:7`, fromAddress: GACHA, qualifies: true, amountUsdc: "50" });
    expect(p.checks.map((c) => [c.id, c.passed])).toEqual([["tx_success", true], ["received", true], ["from_gacha", true], ["in_window", true]]);
    expect(byId(p.checks, "from_gacha").reason).toContain(tx.orderId);
  });

  it("resolves a pasted delivery tx to the same pull, stored under the purchase", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ usdc: "100", tokenId: 8n });
    const v = services.base!.verifier;
    const viaPurchase = (await v.verifyTx({ txHash: tx.hash, wallet: BUYER, window })).pulls[0]!;
    const viaDelivery = (await v.verifyTx({ txHash: tx.delivery!.hash, wallet: BUYER.toLowerCase(), window })).pulls[0]!;
    expect(viaDelivery).toMatchObject({ txHash: viaPurchase.txHash, cardId: viaPurchase.cardId, amountUsdc: "100", qualifies: true });
  });

  it("still counts a card that was sold back to the gacha", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ usdc: "25", tokenId: 9n });
    // Buyback: the card goes back to the gacha and is burned; the gacha pays USDC.
    base.add({ from: BUYER, to: GACHA, blockNumber: tx.blockNumber + 100n, logs: [nft721(BUYER, GACHA, 9n), usdcTransfer(GACHA, BUYER, "15"), nft721(GACHA, zeroAddress, 9n)] });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window });
    expect(r.pulls[0]).toMatchObject({ qualifies: true, amountUsdc: "25" });
  });

  it("waits for the card before counting a fresh purchase", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ usdc: "50", deliver: false });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window });
    expect(r.pulls).toEqual([]);
    expect(byId(r.checks, "received").reason).toMatch(/hasn't been delivered yet/);
  });

  it("records a purchase paid in another token with no USD price", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull();
    expect((await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window })).pulls[0]).toMatchObject({ qualifies: true, amountUsdc: null });
  });

  it("refuses other people's pulls, other contracts, reverted, late and unrelated txs", async () => {
    const { base, services } = useFakeChains();
    const v = services.base!.verifier;
    const theirs = base.pull({ to: OTHER, usdc: "100" });
    expect(byId((await v.verifyTx({ txHash: theirs.hash, wallet: BUYER, window })).checks, "received").reason).toMatch(/different wallet/);
    expect((await v.verifyTx({ txHash: theirs.delivery!.hash, wallet: BUYER, window })).pulls).toEqual([]);

    const notGacha = base.pull({ gacha: OTHER, usdc: "100" });
    expect(byId((await v.verifyTx({ txHash: notGacha.hash, wallet: BUYER, window })).checks, "received").reason).toMatch(/Not a Collector Crypt/);

    const fakeReveal = base.add({ from: OTHER, logs: [nft721(zeroAddress, BUYER, 77n), revealLog("wave-fake", BUYER, 77n, OTHER)] });
    expect((await v.verifyTx({ txHash: fakeReveal.hash, wallet: BUYER, window })).pulls).toEqual([]);

    const reverted = base.pull({ usdc: "50", status: "reverted" });
    expect(byId((await v.verifyTx({ txHash: reverted.hash, wallet: BUYER, window })).checks, "tx_success").passed).toBe(false);

    const late = base.pull({ usdc: "50", at: "2026-12-25T00:00:00Z" });
    const lateP = (await v.verifyTx({ txHash: late.hash, wallet: BUYER, window })).pulls[0]!;
    expect([lateP.qualifies, byId(lateP.checks, "in_window").passed]).toEqual([false, false]);

    const plain = base.add({ from: BUYER, logs: [usdcTransfer(BUYER, OTHER, "5")] });
    expect((await v.verifyTx({ txHash: plain.hash, wallet: BUYER, window })).pulls).toEqual([]);
    expect(byId((await v.verifyTx({ txHash: txHash(), wallet: BUYER, window })).checks, "tx_success").reason).toMatch(/not found/);
  });

  it("doesn't count a card sent to a different wallet than the buyer", async () => {
    const { base, services } = useFakeChains();
    const v = services.base!.verifier;
    const gift = base.pull({ usdc: "50", deliverTo: OTHER });
    expect((await v.verifyTx({ txHash: gift.hash, wallet: BUYER, window })).pulls).toEqual([]);
    const forOther = (await v.verifyTx({ txHash: gift.delivery!.hash, wallet: OTHER, window })).pulls[0]!;
    expect([forOther.qualifies, byId(forOther.checks, "from_gacha").reason]).toEqual([false, expect.stringMatching(/No pack purchase/)]);
  });
});

describe("Base scanner", () => {
  it("finds the wallet's card deliveries in chunks and resumes from its cursor", async () => {
    const { base, services } = useFakeChains({ chunkBlocks: 100_000 });
    const a = base.pull({ usdc: "25", at: "2026-12-02T00:00:00Z" });
    const b = base.pull({ usdc: "100", at: "2026-12-05T00:00:00Z" });
    base.pull({ to: OTHER, usdc: "50", at: "2026-12-05T00:00:00Z" });
    base.pull({ usdc: "50", at: "2026-12-06T00:00:00Z", deliver: false }); // card not delivered yet
    base.add({ from: OTHER, blockNumber: blockAt("2026-12-07T00:00:00Z"), logs: [revealLog("wave-x", BUYER, 5n, OTHER)] }); // not the reveal contract

    const first = await services.base!.scanner.scan({ wallet: BUYER, window, cursor: null });
    expect(first.txHashes.sort()).toEqual([a.delivery!.hash, b.delivery!.hash].map((h) => h.toLowerCase()).sort());
    expect(first.cursor).toBe((base.head - HEAD_LAG).toString()); // window still open: scans to a minute behind the head
    expect(base.getLogsCalls.length).toBeGreaterThan(3);

    const again = await services.base!.scanner.scan({ wallet: BUYER, window, cursor: first.cursor });
    expect(again.txHashes).toEqual([]);
  });

  it("reads a little past a closed window for cards bought just before it ended", async () => {
    const { base, services } = useFakeChains();
    const closed = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-02T00:00:00Z") }; // already over
    base.head = blockAt("2026-12-03T00:00:00Z");
    const lastMinute = base.pull({ usdc: "50", at: "2026-12-01T23:59:50Z" }); // card arrives after the window ends
    const r = await services.base!.scanner.scan({ wallet: BUYER, window: closed, cursor: null });
    expect(r.txHashes).toEqual([lastMinute.delivery!.hash.toLowerCase()]);
  });
});

describe("prize transfer verification", () => {
  it("Base: accepts delivery to the winner, refuses delivery elsewhere", async () => {
    const { base, services } = useFakeChains();
    const t = services.base!.transfers;
    const good = base.add({ from: TREASURY, logs: [nft721(TREASURY, BUYER, 42n)] });
    expect(await t.verifyTransfer({ txHash: good.hash, expectedRecipient: BUYER })).toMatchObject({ ok: true, cardId: expect.stringMatching(/:42$/) });
    expect((await t.verifyTransfer({ txHash: good.hash, expectedRecipient: BUYER, cardId: "7" })).ok).toBe(false);
    const bad = base.add({ from: TREASURY, logs: [nft721(TREASURY, OTHER, 42n)] });
    expect((await t.verifyTransfer({ txHash: bad.hash, expectedRecipient: BUYER })).reason).toMatch(/not the winner's wallet/);
    const erc20 = base.add({ from: TREASURY, logs: [usdcTransfer(TREASURY, BUYER, "5")] });
    expect((await t.verifyTransfer({ txHash: erc20.hash, expectedRecipient: BUYER })).ok).toBe(false);
  });

  it("Solana: accepts delivery to the winner, refuses delivery elsewhere", async () => {
    const { solana, services } = useFakeChains();
    const t = services.solana!.transfers;
    const good = solana.pull({ from: SOL_MARKET, to: SOL_BUYER });
    expect(await t.verifyTransfer({ txHash: good.signature, expectedRecipient: SOL_BUYER })).toMatchObject({ ok: true, cardId: good.mint });
    expect((await t.verifyTransfer({ txHash: good.signature, expectedRecipient: SOL_OTHER })).ok).toBe(false);
    const failed = solana.pull({ to: SOL_BUYER, err: { x: 1 } });
    expect((await t.verifyTransfer({ txHash: failed.signature, expectedRecipient: SOL_BUYER })).reason).toMatch(/failed/);
  });
});
