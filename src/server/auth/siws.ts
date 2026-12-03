import "server-only";
import { createPublicKey, verify } from "node:crypto";
import bs58 from "bs58";
import { isSolanaAddress } from "@/lib/chains";
import { db, type DbTx } from "../db";
import { appOrigin, getEnv, type Env } from "../env";
import { assertNonceUsable, consumeNonce, createNonce, SIGN_IN_STATEMENT, SignInError } from "./nonce";

/**
 * Sign-In with Solana. Same shape as EIP-4361 (and the format Phantom/Solflare use for
 * `solana:signIn`), with "Solana account" and a cluster name as the chain id.
 */
export function buildSiwsMessage(f: {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}) {
  return [
    `${f.domain} wants you to sign in with your Solana account:`,
    f.address,
    "",
    f.statement,
    "",
    `URI: ${f.uri}`,
    "Version: 1",
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
    `Expiration Time: ${f.expirationTime}`,
  ].join("\n");
}

const SIWS_RE =
  /^(?<domain>[^\s]+) wants you to sign in with your Solana account:\n(?<address>[1-9A-HJ-NP-Za-km-z]{32,44})\n\n(?<statement>[^\n]*)\n\nURI: (?<uri>[^\n]+)\nVersion: (?<version>[^\n]+)\nChain ID: (?<chainId>[^\n]+)\nNonce: (?<nonce>[A-Za-z0-9]+)\nIssued At: (?<issuedAt>[^\n]+)\nExpiration Time: (?<expirationTime>[^\n]+)$/;

export function isSiwsMessage(message: string) {
  return /^[^\s]+ wants you to sign in with your Solana account:\n/.test(message);
}

export async function issueSiwsNonce(address: string, deps: { db?: DbTx; env?: Env; now?: Date } = {}) {
  const env = deps.env ?? getEnv();
  const now = deps.now ?? new Date();
  const { value, expiresAt } = await createNonce(address, now, deps.db ?? db);
  const message = buildSiwsMessage({
    domain: env.APP_DOMAIN,
    address,
    statement: SIGN_IN_STATEMENT,
    uri: appOrigin(env),
    chainId: env.SOLANA_CLUSTER,
    nonce: value,
    issuedAt: now.toISOString(),
    expirationTime: expiresAt.toISOString(),
  });
  return { nonce: value, message, expiresAt };
}

/** ed25519 verify using Node's crypto; the public key is the 32-byte Solana address. */
export function verifyEd25519(address: string, message: string, signature: Uint8Array) {
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(bs58.decode(address)).toString("base64url") },
    format: "jwk",
  });
  return verify(null, Buffer.from(message, "utf8"), key, signature);
}

/** Validate a signed SIWS message. `signature` is base58 (what wallets return, encoded). */
export async function verifySiwsLogin(
  input: { message: string; signature: string },
  deps: { db?: DbTx; env?: Env; now?: Date } = {},
): Promise<string> {
  const tx = deps.db ?? db;
  const env = deps.env ?? getEnv();
  const now = deps.now ?? new Date();

  const m = SIWS_RE.exec(input.message)?.groups;
  if (!m) throw new SignInError("Malformed sign-in message");
  if (m.domain !== env.APP_DOMAIN) throw new SignInError("Sign-in message is for a different domain");
  if (m.chainId !== env.SOLANA_CLUSTER) throw new SignInError("Sign-in message is for a different chain");
  if (m.version !== "1") throw new SignInError("Unsupported sign-in version");
  if (m.uri !== appOrigin(env)) throw new SignInError("Sign-in message URI does not match this app");
  const exp = new Date(m.expirationTime!);
  if (Number.isNaN(exp.getTime()) || exp <= now) throw new SignInError("Sign-in message expired");
  const address = m.address!;
  if (!isSolanaAddress(address)) throw new SignInError("Invalid address in sign-in message");

  const nonce = await assertNonceUsable(m.nonce!, address, now, tx);

  let sig: Uint8Array;
  try {
    sig = bs58.decode(input.signature);
  } catch {
    throw new SignInError("Signature does not match the address");
  }
  let valid = false;
  try {
    valid = sig.length === 64 && verifyEd25519(address, input.message, sig);
  } catch {
    valid = false;
  }
  if (!valid) throw new SignInError("Signature does not match the address");

  await consumeNonce(nonce.id, now, tx);
  return address;
}
