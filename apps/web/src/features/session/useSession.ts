import { signText } from "bowline";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";

import { VAULT_ADDRESS } from "../../chain/generated/contracts.js";
import { COSMOS_CHAIN_ID } from "../../chain/rest.js";
import { refusalMessage } from "../../ui/refusals.js";
import { expiryIn, randomNonce, sessionText } from "../console/approvalText.js";

export const SESSION_SECONDS = 2 * 3600;

export interface SignedSession {
  text: string;
  signature: unknown;
  expiryUnix: number;
}

const keyFor = (address: string) => `refundguard.session.${address.toLowerCase()}`;

function stored(address: string | undefined): SignedSession | null {
  if (!address) return null;
  try {
    const s = JSON.parse(sessionStorage.getItem(keyFor(address)) ?? "null") as SignedSession | null;
    return s && s.expiryUnix > Date.now() / 1000 + 60 ? s : null;
  } catch {
    return null;
  }
}

/** The customer signs the session text once in QoreX; every chat request carries it. */
export function useSession() {
  const { address } = useAccount();
  const [session, setSession] = useState<SignedSession | null>(() => stored(address));
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setSession(stored(address)), [address]);

  const signIn = useCallback(async () => {
    if (!address) return;
    setSigning(true);
    setError(null);
    try {
      const expiry = expiryIn(SESSION_SECONDS);
      const text = sessionText({ vault: VAULT_ADDRESS, customer: address, nonce: randomNonce(), expiry });
      const signed = await signText({ chainId: COSMOS_CHAIN_ID, signer: address, text });
      const next = { text, signature: signed.raw, expiryUnix: Number(expiry) };
      sessionStorage.setItem(keyFor(address), JSON.stringify(next));
      setSession(next);
    } catch (err) {
      setError(refusalMessage(err));
    } finally {
      setSigning(false);
    }
  }, [address]);

  const signOut = useCallback(() => {
    if (address) sessionStorage.removeItem(keyFor(address));
    setSession(null);
  }, [address]);

  return { address, session, signIn, signOut, signing, error };
}
