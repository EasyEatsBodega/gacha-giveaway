import "server-only";
import { randomBytes } from "node:crypto";
import { db, type DbTx } from "../db";
import { HttpError } from "../http";

export const NONCE_TTL_MS = 10 * 60 * 1000;
export const SIGN_IN_STATEMENT = "Sign in to the pack giveaway. This does not send a transaction or cost anything.";

export class SignInError extends HttpError {
  constructor(message: string) {
    super(401, message);
  }
}

/** 128 bits from the OS CSPRNG, hex-encoded (sign-in nonces must be alphanumeric). */
export function generateNonce() {
  return randomBytes(16).toString("hex");
}

export async function createNonce(address: string, now: Date, tx: DbTx = db) {
  const value = generateNonce();
  const expiresAt = new Date(now.getTime() + NONCE_TTL_MS);
  await tx.nonce.create({ data: { value, address, issuedAt: now, expiresAt } });
  return { value, expiresAt };
}

/** Read-only check: exists, belongs to `address`, unused, unexpired. */
export async function assertNonceUsable(value: string, address: string, now: Date, tx: DbTx = db) {
  const nonce = await tx.nonce.findUnique({ where: { value } });
  if (!nonce || nonce.address !== address) throw new SignInError("Unknown nonce");
  if (nonce.usedAt) throw new SignInError("Nonce already used");
  if (nonce.expiresAt <= now) throw new SignInError("Nonce expired");
  return nonce;
}

/** Consume atomically, after the signature checks out, so two concurrent submissions can't both succeed. */
export async function consumeNonce(id: string, now: Date, tx: DbTx = db) {
  const consumed = await tx.nonce.updateMany({
    where: { id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (consumed.count !== 1) throw new SignInError("Nonce already used");
}
