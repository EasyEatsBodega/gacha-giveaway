import { describe, expect, it } from "vitest";
import { getAddress, type Address } from "viem";
import { BaseNftTransferVerifier, BasePurchaseVerifier, BaseUsdcPurchaseScanner } from "@/server/verification/base";
import { BUYER, FakeChain, nftTransfer, OTHER, PURCHASE_SELECTOR, TREASURY, txHash, usdcTransfer, blockAt } from "./fixtures/base-chain";
import { GACHA, NFT, USDC } from "./test-env";

const window = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-20T00:00:00Z") };

function setup(selectors = [PURCHASE_SELECTOR]) {
  const chain = new FakeChain();
  const verifier = new BasePurchaseVerifier({
    client: chain.reader(),
    gachaContracts: [getAddress(GACHA)],
    purchaseSelectors: selectors,
    usdc: getAddress(USDC),
  });
  return { chain, verify: (hash: string, claimant: Address = BUYER) => verifier.verify({ txHash: hash, claimant, window }) };
}

const byId = (r: { checks: { id: string; passed: boolean; reason: string }[] }, id: string) => r.checks.find((c) => c.id === id)!;

describe("BasePurchaseVerifier", () => {
  it("passes every check for a valid purchase and records the USDC paid", async () => {
    const { chain, verify } = setup();
    const tx = chain.purchase({ usdc: "50" });
    const r = await verify(tx.hash);
    expect(r.checks.map((c) => [c.id, c.passed])).toEqual([
      ["tx_success", true],
      ["payer", true],
      ["pack_purchase", true],
      ["in_window", true],
    ]);
    expect(r.allPassed).toBe(true);
    expect(r.amountUsdc).toBe("50");
    expect(r.timestamp?.toISOString()).toBe("2026-12-10T12:00:00.000Z");
  });

  describe("check 1: exists and succeeded", () => {
    it("fails for an unknown hash and skips the rest", async () => {
      const { verify } = setup();
      const r = await verify(txHash());
      expect(byId(r, "tx_success")).toMatchObject({ passed: false, reason: expect.stringMatching(/not found/) });
      expect(r.checks.slice(1).every((c) => !c.passed && c.reason.startsWith("Not checked"))).toBe(true);
    });
    it("fails for a reverted tx", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ status: "reverted" }).hash);
      expect(byId(r, "tx_success")).toMatchObject({ passed: false, reason: "Transaction reverted" });
      expect(r.allPassed).toBe(false);
    });
  });

  describe("check 2: tx.from is the claimant", () => {
    it("fails when someone else sent it", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ from: OTHER }).hash, BUYER);
      expect(byId(r, "payer").passed).toBe(false);
      expect(byId(r, "payer").reason).toContain(OTHER);
    });
    it("compares addresses case-insensitively", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase().hash, BUYER.toLowerCase() as Address);
      expect(byId(r, "payer").passed).toBe(true);
    });
  });

  describe("check 3: pack purchase on a gacha contract", () => {
    it("fails when calling a different contract", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ to: getAddress("0x9999999999999999999999999999999999999999") }).hash);
      expect(byId(r, "pack_purchase")).toMatchObject({ passed: false, reason: expect.stringMatching(/not a configured gacha contract/) });
    });
    it("fails when calling a non-purchase function on the gacha contract", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ input: "0xdeadbeef" }).hash);
      expect(byId(r, "pack_purchase")).toMatchObject({ passed: false, reason: expect.stringMatching(/not a pack-purchase function/) });
    });
    it("fails for contract creation", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ to: null }).hash);
      expect(byId(r, "pack_purchase").passed).toBe(false);
    });
    it("only checks the contract when no selectors are configured, and says so", async () => {
      const { chain, verify } = setup([]);
      const r = await verify(chain.purchase({ input: "0xdeadbeef" }).hash);
      expect(byId(r, "pack_purchase")).toMatchObject({ passed: true, reason: expect.stringMatching(/not checked/) });
    });
  });

  describe("check 4: purchase window", () => {
    it("fails before the window", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ at: "2026-12-01T00:00:00Z" }).hash); // exactly at start: ok
      expect(byId(r, "in_window").passed).toBe(true);
      chain.head = blockAt("2026-12-31T00:00:00Z");
      const early = chain.add({ from: BUYER, blockNumber: -10n, logs: [usdcTransfer(BUYER, TREASURY, "50")] });
      const r2 = await verify(early.hash);
      expect(byId(r2, "in_window").passed).toBe(false);
    });
    it("fails after the window", async () => {
      const { chain, verify } = setup();
      const r = await verify(chain.purchase({ at: "2026-12-25T00:00:00Z" }).hash);
      expect(byId(r, "in_window")).toMatchObject({ passed: false, reason: expect.stringMatching(/outside/) });
    });
  });

  it("only counts USDC sent by the claimant", async () => {
    const { chain, verify } = setup();
    const tx = chain.add({
      from: BUYER,
      logs: [usdcTransfer(BUYER, TREASURY, "25"), usdcTransfer(BUYER, GACHA as Address, "0.5"), usdcTransfer(TREASURY, BUYER, "10")],
    });
    expect((await verify(tx.hash)).amountUsdc).toBe("25.5");
  });
});

describe("BaseUsdcPurchaseScanner", () => {
  it("finds txs where the wallet sent USDC, flags payments to a gacha contract, and chunks ranges", async () => {
    const chain = new FakeChain();
    const scanner = new BaseUsdcPurchaseScanner({ client: chain.reader(), usdc: getAddress(USDC), gachaContracts: [getAddress(GACHA)], chunkBlocks: 100_000 });
    const a = chain.purchase({ at: "2026-12-02T00:00:00Z" });
    const b = chain.purchase({ at: "2026-12-05T00:00:00Z", payTo: getAddress(GACHA) });
    chain.purchase({ from: OTHER, at: "2026-12-05T00:00:00Z" });
    const from = await scanner.blockAtOrAfter(new Date("2026-12-01T00:00:00Z"));
    const to = await scanner.blockAtOrBefore(new Date("2026-12-20T00:00:00Z"));
    expect(from).toBe(0n);
    expect(to).toBe(blockAt("2026-12-20T00:00:00Z"));
    const found = await scanner.candidateTxs(BUYER, from, to);
    expect(found).toEqual(
      expect.arrayContaining([
        { txHash: a.hash.toLowerCase(), paidGacha: false },
        { txHash: b.hash.toLowerCase(), paidGacha: true },
      ]),
    );
    expect(found).toHaveLength(2);
    expect(chain.getLogsCalls.length).toBeGreaterThan(1);
  });
});

describe("BaseNftTransferVerifier", () => {
  const verifier = (chain: FakeChain) => new BaseNftTransferVerifier({ client: chain.reader(), nftContracts: [getAddress(NFT)] });

  it("accepts a transfer to the expected wallet and reads the token id", async () => {
    const chain = new FakeChain();
    const tx = chain.add({ from: TREASURY, logs: [nftTransfer(TREASURY, BUYER, 42n)] });
    const r = await verifier(chain).verifyTransfer({ txHash: tx.hash, expectedRecipient: BUYER });
    expect(r).toMatchObject({ ok: true, tokenId: "42" });
  });

  it("refuses a transfer to a different wallet", async () => {
    const chain = new FakeChain();
    const tx = chain.add({ from: TREASURY, logs: [nftTransfer(TREASURY, OTHER, 42n)] });
    const r = await verifier(chain).verifyTransfer({ txHash: tx.hash, expectedRecipient: BUYER });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not the winner's wallet/);
  });

  it("refuses NFTs from an unconfigured contract, ERC-20 transfers, and reverted txs", async () => {
    const chain = new FakeChain();
    const otherNft = chain.add({ from: TREASURY, logs: [nftTransfer(TREASURY, BUYER, 1n, getAddress("0x3333333333333333333333333333333333333333"))] });
    const erc20 = chain.add({ from: TREASURY, logs: [usdcTransfer(TREASURY, BUYER, "5")] });
    const reverted = chain.add({ from: TREASURY, status: "reverted", logs: [nftTransfer(TREASURY, BUYER, 1n)] });
    for (const t of [otherNft, erc20, reverted]) {
      expect((await verifier(chain).verifyTransfer({ txHash: t.hash, expectedRecipient: BUYER })).ok).toBe(false);
    }
  });

  it("requires the named token id when one is given", async () => {
    const chain = new FakeChain();
    const tx = chain.add({ from: TREASURY, logs: [nftTransfer(TREASURY, BUYER, 42n)] });
    expect((await verifier(chain).verifyTransfer({ txHash: tx.hash, expectedRecipient: BUYER, tokenId: "7" })).ok).toBe(false);
  });
});
