import "server-only";
import { cookies } from "next/headers";
import { getIronSession, type SessionOptions } from "iron-session";
import { getEnv, isLocalDomain } from "./env";

export type SessionData = {
  /** EVM (checksummed) or Solana address, verified by SIWE / SIWS. */
  address?: string;
  signedInAt?: number;
};

export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export function sessionOptions(): SessionOptions {
  const env = getEnv();
  return {
    cookieName: "bogo_session",
    password: env.SESSION_SECRET,
    ttl: SESSION_TTL_SECONDS,
    cookieOptions: {
      httpOnly: true,
      // Browsers accept Secure cookies on http://localhost, but Safari does not, so relax it only there.
      secure: !isLocalDomain(env.APP_DOMAIN),
      sameSite: "strict",
      path: "/",
    },
  };
}

export async function getSession() {
  return getIronSession<SessionData>(await cookies(), sessionOptions());
}

/** The signed-in address, or null. */
export async function getSessionAddress(): Promise<string | null> {
  const session = await getSession();
  return session.address ?? null;
}
