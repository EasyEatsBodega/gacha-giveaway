export const sessionState: { address: string | null } = { address: null };
export function signInAs(address: string | null) {
  sessionState.address = address;
}
