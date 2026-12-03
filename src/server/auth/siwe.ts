import "server-only";
import { randomBytes } from "node:crypto";
import { SiweMessage } from "siwe";
import type { Address, Hex, PublicClient } from "viem";
import { db, type DbTx } from "../db";
import { appOrigin, getEnv, type Env } from "../env";
import { HttpError, unauthorized } from "../http";
import { normalizeAddress } from "../address";
import { audit } from "../audit";
import { getPublicClient } from "../chain/client";

export const NONCE_TTL_MS = 10 * 60 * 1000;
const STATEMENT = "Sign in to the BOGO pack claim app. This does not send a transaction or cost gas.";

/** 128 bits from the OS CSPRNG, hex-encoded (SIWE nonces must be alphanumeric). */
export function generateNonce() {
  return randomBytes(16).toString("hex");
}

/**
 * Step 1: create a single-use nonce bound to the address and return the exact EIP-4361
 * message for the wallet to sign. The server builds the message so every field is ours.
 */
export async function issueNonce(address: Address, deps: { db?: DbTx; env?: Env; now?: Date } = {}) {
  const tx = deps.db ?? db;
  const env = deps.env ?? getEnv();
  const now = deps.now ?? new Date();
  const value = generateNonce();
  const expiresAt = new Date(now.getTime() + NONCE_TTL_MS);

  await tx.nonce.create({ data: { value, address, issuedAt: now, expiresAt } });

  const message = new SiweMessage({
    domain: env.APP_DOMAIN,
    address,
    statement: STATEMENT,
    uri: appOrigin(env),
    version: "1",
    chainId: env.CHAIN_ID,
    nonce: value,
    issuedAt: now.toISOString(),
    expirationTime: expiresAt.toISOString(),
  }).prepareMessage();

  return { nonce: value, message, expiresAt };
}

export class SiweError extends HttpError {
  constructor(message: string) {
    super(401, message);
  }
}

/**
 * Step 2: validate the signed message and return the verified address.
 * Signature check is viem's publicClient.verifyMessage, which handles EOAs,
 * EIP-1271 contract wallets and undeployed EIP-6492 smart wallets.
 */
export async function verifySiweLogin(
  input: { message: string; signature: Hex },
  deps: { db?: DbTx; env?: Env; client?: Pick<PublicClient, "verifyMessage">; now?: Date } = {},
): Promise<Address> {
  const tx = deps.db ?? db;
  const env = deps.env ?? getEnv();
  const client = deps.client ?? getPublicClient();
  const now = deps.now ?? new Date();

  let msg: SiweMessage;
  try {
    msg = new SiweMessage(input.message);
  } catch {
    throw new SiweError("Malformed sign-in message");
  }

  if (msg.domain !== env.APP_DOMAIN) throw new SiweError("Sign-in message is for a different domain");
  if (Number(msg.chainId) !== env.CHAIN_ID) throw new SiweError("Sign-in message is for a different chain");
  if (msg.version !== "1") throw new SiweError("Unsupported SIWE version");
  let uriOrigin: string | null = null;
  try {
    uriOrigin = new URL(msg.uri).origin;
  } catch {}
  if (uriOrigin !== appOrigin(env)) throw new SiweError("Sign-in message URI does not match this app");
  if (msg.expirationTime && new Date(msg.expirationTime) <= now) throw new SiweError("Sign-in message expired");
  if (msg.notBefore && new Date(msg.notBefore) > now) throw new SiweError("Sign-in message not yet valid");

  const address = normalizeAddress(msg.address);
  if (!address) throw new SiweError("Invalid address in sign-in message");

  const nonce = await tx.nonce.findUnique({ where: { value: msg.nonce } });
  if (!nonce || nonce.address !== address) throw new SiweError("Unknown nonce");
  if (nonce.usedAt) throw new SiweError("Nonce already used");
  if (nonce.expiresAt <= now) throw new SiweError("Nonce expired");

  let valid = false;
  try {
    valid = await client.verifyMessage({ address, message: input.message, signature: input.signature });
  } catch {
    valid = false;
  }
  if (!valid) throw new SiweError("Signature does not match the address");

  // Consume atomically so two concurrent submissions of the same signature can't both succeed.
  const consumed = await tx.nonce.updateMany({
    where: { id: nonce.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (consumed.count !== 1) throw new SiweError("Nonce already used");

  await audit(tx, { actor: address, action: "auth.login" });
  return address;
}

export function assertSignedIn(address: Address | null): Address {
  if (!address) throw unauthorized();
  return address;
}
