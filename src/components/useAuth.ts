"use client";

import { useCallback, useEffect, useState } from "react";
import { useSignMessage } from "wagmi";
import { api } from "./api";

export type Me = { address: string | null; isAdmin: boolean };

/** Session state plus Sign-In with Ethereum. The server builds the message; the wallet just signs it. */
export function useAuth() {
  const [me, setMe] = useState<Me | null>(null);
  const [signing, setSigning] = useState(false);
  const { signMessageAsync } = useSignMessage();

  const refresh = useCallback(async () => setMe(await api<Me>("/api/auth/me")), []);
  useEffect(() => {
    refresh().catch(() => setMe({ address: null, isAdmin: false }));
  }, [refresh]);

  const signIn = useCallback(
    async (address: string) => {
      setSigning(true);
      try {
        const { message } = await api<{ message: string }>(`/api/auth/nonce?address=${address}`);
        const signature = await signMessageAsync({ message });
        const res = await api<Me>("/api/auth/verify", { body: { message, signature } });
        setMe(res);
        return res;
      } finally {
        setSigning(false);
      }
    },
    [signMessageAsync],
  );

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { body: {} });
    setMe({ address: null, isAdmin: false });
  }, []);

  return { me, signing, signIn, signOut, refresh };
}
