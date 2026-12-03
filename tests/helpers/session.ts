import type { Address } from "viem";
export const sessionState: { address: Address | null } = { address: null };
export function signInAs(address: string | null) {
  sessionState.address = address as Address | null;
}
