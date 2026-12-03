import "server-only";
import { SiweMessage } from "siwe";
import type { Address, Hex, PublicClient } from "viem";
import { db, type DbTx } from "../db";
import { appOrigin, getEnv, type Env } from "../env";
import { normalizeAnyAddress } from "../address";
import { getPublicClient } from "../chain/client";
import { assertNonceUsable, consumeNonce, createNonce, SIGN_IN_STATEMENT, SignInError } from "./nonce";

export { NONCE_TTL_MS } from "./nonce";
export const SiweError = SignInError;

/** EIP-4361 message for an EVM wallet. The server builds it so every field is ours. */
export async function issueNonce(address: Address, deps: { db?: DbTx; env?: Env; now?: Date } = {}) {
  const env = deps.env ?? getEnv();
  const now = deps.now ?? new Date();
  const { value, expiresAt } = await createNonce(address, now, deps.db ?? db);
  const message = new SiweMessage({
    domain: env.APP_DOMAIN,
    address,
    statement: SIGN_IN_STATEMENT,
    uri: appOrigin(env),
    version: "1",
    chainId: env.CHAIN_ID,
    nonce: value,
    issuedAt: now.toISOString(),
    expirationTime: expiresAt.toISOString(),
  }).prepareMessage();
  return { nonce: value, message, expiresAt };
}

/**
 * Validate a signed EIP-4361 message and return the verified address. The signature check is
 * viem's publicClient.verifyMessage: EOAs, EIP-1271 contract wallets and undeployed EIP-6492
 * smart wallets (Coinbase Smart Wallet) all work.
 */
export async function verifySiweLogin(
  input: { message: string; signature: Hex },
  deps: { db?: DbTx; env?: Env; client?: Pick<PublicClient, "verifyMessage">; now?: Date } = {},
): Promise<Address> {
  const tx = deps.db ?? db;
  const env = deps.env ?? getEnv();
  const now = deps.now ?? new Date();

  let msg: SiweMessage;
  try {
    msg = new SiweMessage(input.message);
  } catch {
    throw new SignInError("Malformed sign-in message");
  }

  if (msg.domain !== env.APP_DOMAIN) throw new SignInError("Sign-in message is for a different domain");
  if (Number(msg.chainId) !== env.CHAIN_ID) throw new SignInError("Sign-in message is for a different chain");
  if (msg.version !== "1") throw new SignInError("Unsupported SIWE version");
  let uriOrigin: string | null = null;
  try {
    uriOrigin = new URL(msg.uri).origin;
  } catch {}
  if (uriOrigin !== appOrigin(env)) throw new SignInError("Sign-in message URI does not match this app");
  if (msg.expirationTime && new Date(msg.expirationTime) <= now) throw new SignInError("Sign-in message expired");
  if (msg.notBefore && new Date(msg.notBefore) > now) throw new SignInError("Sign-in message not yet valid");

  const n = normalizeAnyAddress(msg.address);
  if (!n || n.chain !== "base") throw new SignInError("Invalid address in sign-in message");
  const address = n.address as Address;

  const nonce = await assertNonceUsable(msg.nonce, address, now, tx);

  const client = deps.client ?? getPublicClient();
  let valid = false;
  try {
    valid = await client.verifyMessage({ address, message: input.message, signature: input.signature });
  } catch {
    valid = false;
  }
  if (!valid) throw new SignInError("Signature does not match the address");

  await consumeNonce(nonce.id, now, tx);
  return address;
}
