import { describe, expect, it } from "vitest";
import { createPublicClient, custom, encodeAbiParameters, getAddress, type PublicClient } from "viem";
import { base } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SiweMessage } from "siwe";
import { db } from "@/server/db";
import { issueNonce, NONCE_TTL_MS, verifySiweLogin } from "@/server/auth/siwe";
import { setPublicClient } from "@/server/chain/client";
import { GET as nonceRoute } from "@/app/api/auth/nonce/route";
import { POST as verifyRoute } from "@/app/api/auth/verify/route";
import { sessionState } from "./helpers/session";
import { req } from "./helpers/http";
import { APP_DOMAIN, ORIGIN } from "./test-env";

/** EOA path: viem's on-chain validator call fails, so it falls back to ECDSA recovery. */
const eoaClient = createPublicClient({
  chain: base,
  transport: custom({
    async request({ method }) {
      if (method === "eth_call") throw Object.assign(new Error("execution reverted"), { code: 3 });
      throw new Error(`unexpected ${method}`);
    },
  }),
}) as PublicClient;

/** Smart-wallet path: the EIP-1271 / EIP-6492 validator eth_call answers `valid`. */
function contractWalletClient(valid: boolean) {
  const calls: string[] = [];
  const client = createPublicClient({
    chain: base,
    transport: custom({
      async request({ method }) {
        calls.push(method);
        if (method === "eth_call") return encodeAbiParameters([{ type: "bool" }], [valid]);
        throw new Error(`unexpected ${method}`);
      },
    }),
  }) as PublicClient;
  return { client, calls };
}

const alice = privateKeyToAccount(generatePrivateKey());
const mallory = privateKeyToAccount(generatePrivateKey());

function rebuild(message: string, patch: Partial<SiweMessage>) {
  const m = new SiweMessage(message);
  Object.assign(m, patch);
  return m.prepareMessage();
}

describe("SIWE sign-in", () => {
  it("accepts a valid EOA signature and consumes the nonce", async () => {
    const { message, nonce } = await issueNonce(alice.address);
    const signature = await alice.signMessage({ message });
    const addr = await verifySiweLogin({ message, signature }, { client: eoaClient });
    expect(addr).toBe(getAddress(alice.address));
    const row = await db.nonce.findUnique({ where: { value: nonce } });
    expect(row?.usedAt).not.toBeNull();
  });

  it("issues a 128-bit nonce bound to the address with a 10 minute expiry", async () => {
    const now = new Date();
    const { nonce, message, expiresAt } = await issueNonce(alice.address, { now });
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(expiresAt.getTime() - now.getTime()).toBe(NONCE_TTL_MS);
    const parsed = new SiweMessage(message);
    expect(parsed.domain).toBe(APP_DOMAIN);
    expect(parsed.chainId).toBe(8453);
    expect(parsed.uri).toBe(ORIGIN);
    expect(parsed.address).toBe(alice.address);
  });

  it("rejects a message for the wrong domain", async () => {
    const { message } = await issueNonce(alice.address);
    const evil = rebuild(message, { domain: "evil.example" });
    const signature = await alice.signMessage({ message: evil });
    await expect(verifySiweLogin({ message: evil, signature }, { client: eoaClient })).rejects.toThrow(/different domain/);
  });

  it("rejects a message for the wrong chain", async () => {
    const { message } = await issueNonce(alice.address);
    const wrong = rebuild(message, { chainId: 1 });
    const signature = await alice.signMessage({ message: wrong });
    await expect(verifySiweLogin({ message: wrong, signature }, { client: eoaClient })).rejects.toThrow(/different chain/);
  });

  it("rejects an expired nonce", async () => {
    const issued = new Date(Date.now() - NONCE_TTL_MS - 60_000);
    const { message } = await issueNonce(alice.address, { now: issued });
    const signature = await alice.signMessage({ message });
    await expect(verifySiweLogin({ message, signature }, { client: eoaClient })).rejects.toThrow(/expired/);
  });

  it("rejects a reused nonce", async () => {
    const { message } = await issueNonce(alice.address);
    const signature = await alice.signMessage({ message });
    await verifySiweLogin({ message, signature }, { client: eoaClient });
    await expect(verifySiweLogin({ message, signature }, { client: eoaClient })).rejects.toThrow(/already used/);
  });

  it("rejects a nonce issued for a different address", async () => {
    const { nonce } = await issueNonce(mallory.address);
    const { message } = await issueNonce(alice.address);
    const swapped = rebuild(message, { nonce });
    const signature = await alice.signMessage({ message: swapped });
    await expect(verifySiweLogin({ message: swapped, signature }, { client: eoaClient })).rejects.toThrow(/Unknown nonce/);
  });

  it("rejects a signature from a different address", async () => {
    const { message, nonce } = await issueNonce(alice.address);
    const signature = await mallory.signMessage({ message });
    await expect(verifySiweLogin({ message, signature }, { client: eoaClient })).rejects.toThrow(/does not match/);
    // A failed signature must not burn the real user's nonce.
    expect((await db.nonce.findUnique({ where: { value: nonce } }))?.usedAt).toBeNull();
  });

  it("accepts a smart-wallet (EIP-1271) signature via viem verifyMessage", async () => {
    const smartWallet = getAddress("0x5a17000000000000000000000000000000001271");
    const { message } = await issueNonce(smartWallet);
    const { client, calls } = contractWalletClient(true);
    const addr = await verifySiweLogin({ message, signature: `0x${"ab".repeat(100)}` }, { client });
    expect(addr).toBe(smartWallet);
    expect(calls).toContain("eth_call");
  });

  it("rejects a smart-wallet signature the contract says is invalid", async () => {
    const smartWallet = getAddress("0x5a17000000000000000000000000000000001271");
    const { message } = await issueNonce(smartWallet);
    const { client } = contractWalletClient(false);
    await expect(verifySiweLogin({ message, signature: `0x${"ab".repeat(100)}` }, { client })).rejects.toThrow(/does not match/);
  });
});

describe("auth routes", () => {
  it("full round trip sets the session", async () => {
    setPublicClient(eoaClient);
    const n = await nonceRoute(req(`/api/auth/nonce?address=${alice.address.toLowerCase()}`), undefined);
    expect(n.status).toBe(200);
    const { message } = await n.json();
    const signature = await alice.signMessage({ message });
    const v = await verifyRoute(req("/api/auth/verify", { method: "POST", body: { message, signature } }), undefined);
    expect(v.status).toBe(200);
    expect(sessionState.address).toBe(getAddress(alice.address));
  });

  it("refuses cross-origin POSTs", async () => {
    const res = await verifyRoute(req("/api/auth/verify", { method: "POST", body: { message: "x", signature: "0x00" }, origin: "https://evil.example" }), undefined);
    expect(res.status).toBe(403);
    const none = await verifyRoute(req("/api/auth/verify", { method: "POST", body: { message: "x", signature: "0x00" }, origin: null }), undefined);
    expect(none.status).toBe(403);
  });

  it("rate-limits nonce requests per address", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await nonceRoute(req(`/api/auth/nonce?address=${alice.address}`, { headers: { "x-forwarded-for": `10.1.0.${i}` } }), undefined)).status;
    }
    expect(last).toBe(429);
  });
});
