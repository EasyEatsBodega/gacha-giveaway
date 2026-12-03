"use client";

import { useCallback, useEffect, useState } from "react";
import type { ChainKind } from "@/lib/chains";
import { api } from "./api";

export type Me = { address: string | null; chain?: ChainKind | null; isAdmin: boolean };
/** Signs the server-built message with whichever wallet the user connected. */
export type MessageSigner = (message: string) => Promise<string>;

/** Session state plus Sign-In with Ethereum / Solana. The server builds the message; the wallet just signs it. */
export function useAuth() {
  const [me, setMe] = useState<Me | null>(null);
  const [signing, setSigning] = useState(false);

  const refresh = useCallback(async () => setMe(await api<Me>("/api/auth/me")), []);
  useEffect(() => {
    refresh().catch(() => setMe({ address: null, isAdmin: false }));
  }, [refresh]);

  /** `after` runs once the session cookie is set but before the UI switches to the signed-in view. */
  const signIn = useCallback(async (address: string, sign: MessageSigner, after?: () => Promise<unknown>) => {
    setSigning(true);
    try {
      const { message } = await api<{ message: string }>(`/api/auth/nonce?address=${encodeURIComponent(address)}`);
      const signature = await sign(message);
      const res = await api<Me>("/api/auth/verify", { body: { message, signature } });
      try {
        await after?.();
      } finally {
        setMe(res);
      }
      return res;
    } finally {
      setSigning(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { body: {} });
    setMe({ address: null, isAdmin: false });
  }, []);

  return { me, signing, signIn, signOut, refresh };
}
