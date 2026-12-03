import { describe, expect, it } from "vitest";
import { getAddress, zeroAddress } from "viem";
import { useFakeChains } from "./helpers/chain";
import { BUYER, OTHER, TREASURY, blockAt, nft721, txHash, usdcTransfer } from "./fixtures/base-chain";
import { SOL_BUYER, SOL_MARKET, SOL_OTHER, solSig } from "./fixtures/solana-chain";
import { BASE_GACHA, SOL_GACHA } from "./test-env";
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
  it("records a card sent by the gacha, with the USDC paid", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ usdc: "100", tokenId: 7n });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window });
    expect(r.pulls).toHaveLength(1);
    expect(r.pulls[0]).toMatchObject({ chain: "base", qualifies: true, amountUsdc: "100", fromAddress: GACHA });
    expect(r.pulls[0]!.cardId).toMatch(/:7$/);
  });

  it("handles ERC-1155 cards and lowercase wallets", async () => {
    const { base, services } = useFakeChains();
    const tx = base.pull({ erc1155: true });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER.toLowerCase(), window });
    expect(r.pulls[0]!.qualifies).toBe(true);
  });

  it("accepts a mint inside a call to the gacha contract", async () => {
    const { base, services } = useFakeChains();
    const tx = base.add({ from: BUYER, to: GACHA, logs: [nft721(zeroAddress, BUYER, 9n)] });
    const r = await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window });
    expect(byId(r.pulls[0]!.checks, "from_gacha")).toMatchObject({ passed: true, reason: expect.stringMatching(/Minted/) });
  });

  it("refuses cards from elsewhere, other people's pulls, reverted and late txs", async () => {
    const { base, services } = useFakeChains();
    const v = services.base!.verifier;
    const resale = base.pull({ from: OTHER });
    expect((await v.verifyTx({ txHash: resale.hash, wallet: BUYER, window })).pulls[0]!.qualifies).toBe(false);
    const mintElsewhere = base.add({ from: BUYER, to: TREASURY, logs: [nft721(zeroAddress, BUYER, 3n)] });
    expect((await v.verifyTx({ txHash: mintElsewhere.hash, wallet: BUYER, window })).pulls[0]!.qualifies).toBe(false);
    const theirs = base.pull({ to: OTHER });
    expect((await v.verifyTx({ txHash: theirs.hash, wallet: BUYER, window })).pulls).toEqual([]);
    const reverted = base.pull({ status: "reverted" });
    expect((await v.verifyTx({ txHash: reverted.hash, wallet: BUYER, window })).pulls[0]!.qualifies).toBe(false);
    const late = base.pull({ at: "2026-12-25T00:00:00Z" });
    expect(byId((await v.verifyTx({ txHash: late.hash, wallet: BUYER, window })).pulls[0]!.checks, "in_window").passed).toBe(false);
    expect(byId((await v.verifyTx({ txHash: txHash(), wallet: BUYER, window })).checks, "tx_success").reason).toMatch(/not found/);
  });

  it("only counts USDC the wallet itself sent", async () => {
    const { base, services } = useFakeChains();
    const tx = base.add({ from: BUYER, logs: [usdcTransfer(BUYER, TREASURY, "25"), usdcTransfer(TREASURY, BUYER, "10"), nft721(GACHA, BUYER, 11n)] });
    expect((await services.base!.verifier.verifyTx({ txHash: tx.hash, wallet: BUYER, window })).pulls[0]!.amountUsdc).toBe("25");
  });
});

describe("Base scanner", () => {
  it("finds pulls to the wallet in chunks and resumes from its cursor", async () => {
    const { base, services } = useFakeChains({ chunkBlocks: 100_000 });
    const a = base.pull({ at: "2026-12-02T00:00:00Z" });
    const b = base.pull({ at: "2026-12-05T00:00:00Z", erc1155: true });
    base.pull({ to: OTHER, at: "2026-12-05T00:00:00Z" });
    base.pull({ from: OTHER, at: "2026-12-06T00:00:00Z" }); // not from the gacha: filtered by topics
    base.add({ from: BUYER, blockNumber: blockAt("2026-12-07T00:00:00Z"), logs: [usdcTransfer(GACHA, BUYER, "5")] }); // ERC-20 from gacha: ignored

    const first = await services.base!.scanner.scan({ wallet: BUYER, window, cursor: null });
    expect(first.txHashes.sort()).toEqual([a.hash, b.hash].map((h) => h.toLowerCase()).sort());
    expect(first.cursor).toBe(base.head.toString()); // window end is still in the future, so it scans to the head
    expect(base.getLogsCalls.length).toBeGreaterThan(3);

    const again = await services.base!.scanner.scan({ wallet: BUYER, window, cursor: first.cursor });
    expect(again.txHashes).toEqual([]);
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
