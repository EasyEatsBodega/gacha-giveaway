import "server-only";
import type { Address, Hex } from "viem";
import { normalizeAnyAddress } from "@/lib/chains";
import { db } from "../db";
import { audit } from "../audit";
import { chainEnabled } from "../env";
import { badRequest } from "../http";
import { SignInError } from "./nonce";
import { issueNonce, verifySiweLogin } from "./siwe";
import { isSiwsMessage, issueSiwsNonce, verifySiwsLogin } from "./siws";

/** Start sign-in for any supported wallet: returns the exact message the wallet must sign. */
export async function startSignIn(rawAddress: string) {
  const n = normalizeAnyAddress(rawAddress);
  if (!n) throw badRequest("Not a valid Solana or EVM wallet address");
  if (!chainEnabled(n.chain)) throw badRequest(`${n.chain === "solana" ? "Solana" : "Base"} wallets aren't accepted in this giveaway`);
  const r = n.chain === "solana" ? await issueSiwsNonce(n.address) : await issueNonce(n.address as Address);
  return { chain: n.chain, address: n.address, message: r.message, expiresAt: r.expiresAt };
}

/** Finish sign-in. Returns the verified address. */
export async function finishSignIn(input: { message: string; signature: string }) {
  let address: string;
  if (isSiwsMessage(input.message)) {
    if (!chainEnabled("solana")) throw new SignInError("Solana sign-in is disabled");
    address = await verifySiwsLogin(input);
  } else {
    if (!chainEnabled("base")) throw new SignInError("Base sign-in is disabled");
    if (!/^0x[0-9a-fA-F]+$/.test(input.signature)) throw new SignInError("Signature does not match the address");
    address = await verifySiweLogin({ message: input.message, signature: input.signature as Hex });
  }
  await audit(db, { actor: address, action: "auth.login" });
  return address;
}

/** The address a sign-in message claims to be for (used only for rate-limit keys). */
export function claimedAddress(message: string): string | null {
  const second = message.split("\n")[1]?.trim();
  return second ? (normalizeAnyAddress(second)?.address ?? null) : null;
}
