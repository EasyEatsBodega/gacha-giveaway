import { describe, expect, it } from "vitest";
import { createPublicClient, custom, encodeAbiParameters, getAddress, type PublicClient } from "viem";
import { base } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SiweMessage } from "siwe";
import { generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import bs58 from "bs58";
import { buildSiwsMessage, issueSiwsNonce, verifySiwsLogin } from "@/server/auth/siws";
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

/** A Solana keypair: the address is the base58 of the raw 32-byte ed25519 public key. */
function solanaKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x!;
  const address = bs58.encode(Buffer.from(x, "base64url"));
  return { address, sign: (message: string) => bs58.encode(edSign(null, Buffer.from(message, "utf8"), privateKey as KeyObject)) };
}
const sol = solanaKeypair();
const solMallory = solanaKeypair();

function patchSiws(message: string, field: string, value: string) {
  return message.replace(new RegExp(`^${field}: .*$`, "m"), `${field}: ${value}`);
}

describe("Sign-In with Solana", () => {
  it("accepts a valid ed25519 signature and consumes the nonce", async () => {
    const { message, nonce } = await issueSiwsNonce(sol.address);
    expect(message.split("\n")[0]).toBe(`${APP_DOMAIN} wants you to sign in with your Solana account:`);
    expect(message.split("\n")[1]).toBe(sol.address);
    expect(message).toContain("Chain ID: mainnet");
    expect(await verifySiwsLogin({ message, signature: sol.sign(message) })).toBe(sol.address);
    expect((await db.nonce.findUnique({ where: { value: nonce } }))?.usedAt).not.toBeNull();
  });

  it("rejects a signature from a different key and leaves the nonce unused", async () => {
    const { message, nonce } = await issueSiwsNonce(sol.address);
    await expect(verifySiwsLogin({ message, signature: solMallory.sign(message) })).rejects.toThrow(/does not match/);
    expect((await db.nonce.findUnique({ where: { value: nonce } }))?.usedAt).toBeNull();
  });

  it("rejects garbage signatures", async () => {
    const { message } = await issueSiwsNonce(sol.address);
    await expect(verifySiwsLogin({ message, signature: "not-base58-0OIl" })).rejects.toThrow(/does not match/);
    await expect(verifySiwsLogin({ message, signature: bs58.encode(new Uint8Array(10)) })).rejects.toThrow(/does not match/);
  });

  it("rejects a tampered message (signature no longer matches)", async () => {
    const { message } = await issueSiwsNonce(sol.address);
    const signature = sol.sign(message);
    const tampered = patchSiws(message, "Expiration Time", new Date(Date.now() + 86_400_000).toISOString());
    await expect(verifySiwsLogin({ message: tampered, signature })).rejects.toThrow(/does not match/);
  });

  it("rejects the wrong domain, cluster, and URI", async () => {
    const { message } = await issueSiwsNonce(sol.address);
    const wrongDomain = message.replace(APP_DOMAIN, "evil.example");
    await expect(verifySiwsLogin({ message: wrongDomain, signature: sol.sign(wrongDomain) })).rejects.toThrow(/different domain/);
    const wrongCluster = patchSiws(message, "Chain ID", "devnet");
    await expect(verifySiwsLogin({ message: wrongCluster, signature: sol.sign(wrongCluster) })).rejects.toThrow(/different chain/);
    const wrongUri = patchSiws(message, "URI", "https://evil.example");
    await expect(verifySiwsLogin({ message: wrongUri, signature: sol.sign(wrongUri) })).rejects.toThrow(/URI/);
  });

  it("rejects expired, reused, and foreign nonces", async () => {
    const old = await issueSiwsNonce(sol.address, { now: new Date(Date.now() - NONCE_TTL_MS - 60_000) });
    await expect(verifySiwsLogin({ message: old.message, signature: sol.sign(old.message) })).rejects.toThrow(/expired/);

    const { message } = await issueSiwsNonce(sol.address);
    await verifySiwsLogin({ message, signature: sol.sign(message) });
    await expect(verifySiwsLogin({ message, signature: sol.sign(message) })).rejects.toThrow(/already used/);

    const foreign = await issueSiwsNonce(solMallory.address);
    const fresh = await issueSiwsNonce(sol.address);
    const swapped = patchSiws(fresh.message, "Nonce", foreign.nonce);
    await expect(verifySiwsLogin({ message: swapped, signature: sol.sign(swapped) })).rejects.toThrow(/Unknown nonce/);
  });

  it("rejects a hand-built message whose nonce was never issued", async () => {
    const now = new Date();
    const message = buildSiwsMessage({
      domain: APP_DOMAIN, address: sol.address, statement: "hi", uri: ORIGIN, chainId: "mainnet",
      nonce: "0123456789abcdef0123456789abcdef", issuedAt: now.toISOString(), expirationTime: new Date(now.getTime() + 60_000).toISOString(),
    });
    await expect(verifySiwsLogin({ message, signature: sol.sign(message) })).rejects.toThrow(/Unknown nonce/);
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
    expect(await v.json()).toMatchObject({ chain: "base", isAdmin: false });
  });

  it("full round trip for a Solana wallet", async () => {
    const n = await nonceRoute(req(`/api/auth/nonce?address=${sol.address}`), undefined);
    expect(n.status).toBe(200);
    const body = await n.json();
    expect(body).toMatchObject({ chain: "solana", address: sol.address });
    const v = await verifyRoute(req("/api/auth/verify", { method: "POST", body: { message: body.message, signature: sol.sign(body.message) } }), undefined);
    expect(v.status).toBe(200);
    expect(await v.json()).toMatchObject({ address: sol.address, chain: "solana" });
    expect(sessionState.address).toBe(sol.address);
  });

  it("rejects an address that is neither Solana nor EVM", async () => {
    const n = await nonceRoute(req(`/api/auth/nonce?address=hello`), undefined);
    expect(n.status).toBe(400);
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
