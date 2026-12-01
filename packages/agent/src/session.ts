import type { MessageSignature } from "@qorechain/qoresign";
import { checkInstruction, type ChainVerifier } from "bowline/agent";
import { getAddress, isAddress, keccak256, stringToHex, type Hex } from "viem";

import type { AgentConfig, Hex20 } from "./config.js";

export const APP = "refundguard-v1";
/** The web app asks for two hours; anything signed for longer is refused. */
export const MAX_SESSION_SECONDS = 3 * 3600;

export interface SignedText {
  text: string;
  signature: MessageSignature;
}

export interface Session {
  customer: Hex20;
  /** keccak256 of the session text; identifies the session for the turn limit. */
  id: Hex;
  expiryUnix: number;
}

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionError";
  }
}

/** The signature could not be checked (the chain's endpoints did not answer): not the customer's fault. */
export class SessionUnavailable extends Error {
  constructor() {
    super("I can't check your sign-in right now. Please try again in a moment.");
    this.name = "SessionUnavailable";
  }
}

/** A session text is about 230 characters; a signature object about 7,000. Anything much larger is not one. */
export const MAX_SIGNED_TEXT_CHARS = 400;
export const MAX_SIGNATURE_CHARS = 12_000;

/** Whether the error, or what caused it, says the chain's endpoints could not be read. */
export function isNetworkFailure(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const x = e as { code?: unknown; name?: unknown };
    if (x.code === "NETWORK_UNAVAILABLE" || x.name === "TimeoutError" || x.name === "AbortError") return true;
  }
  return false;
}

/** Rejects a signed text or signature too large to be genuine before any work is done on it. */
export function assertSignedShape(signed: { text?: unknown; signature?: unknown }): void {
  if (typeof signed?.text !== "string" || typeof signed.signature !== "object" || signed.signature === null) {
    throw new SessionError("Please sign in again: the session is missing.");
  }
  if (signed.text.length > MAX_SIGNED_TEXT_CHARS || JSON.stringify(signed.signature).length > MAX_SIGNATURE_CHARS) {
    throw new SessionError("Please sign in again: the session is not a RefundGuard session.");
  }
}

/**
 * Checks `refundguard-v1|session|9800|<vault>|<customer>|<nonce>|<expiry>` signed in QoreX by the
 * customer: both signature layers against the customer's registered ML-DSA-87 key (with proof of
 * possession), this vault, and an expiry in the future but not too far.
 */
export async function checkSession(config: AgentConfig, signed: SignedText, opts: { nowUnix?: number; verify?: ChainVerifier } = {}): Promise<Session> {
  assertSignedShape(signed);
  const parts = signed.text.split("|");
  if (parts.length !== 7 || parts[0] !== APP || parts[1] !== "session") throw new SessionError("Please sign in again: this is not a RefundGuard session.");
  const [, , , vault, customer, nonce] = parts;
  if (vault !== config.vault.toLowerCase()) throw new SessionError("Please sign in again: the session is for another shop.");
  if (!isAddress(customer) || !/^\d{1,78}$/.test(nonce)) throw new SessionError("Please sign in again: the session text is malformed.");

  const now = opts.nowUnix ?? Math.floor(Date.now() / 1000);
  let checked;
  try {
    checked = await checkInstruction({
      rest: config.rest,
      chainId: config.chainId,
      signer: customer,
      text: signed.text,
      signature: signed.signature,
      app: APP,
      action: "session",
      nowUnix: now,
      verify: opts.verify,
    });
  } catch (err) {
    if (isNetworkFailure(err)) throw new SessionUnavailable();
    throw new SessionError(`Please sign in again: ${err instanceof Error ? err.message : "the signature does not check out."}`);
  }
  if (checked.expiryUnix > BigInt(now + MAX_SESSION_SECONDS)) throw new SessionError("Please sign in again: the session lasts too long.");
  return { customer: getAddress(customer) as Hex20, id: keccak256(stringToHex(signed.text)), expiryUnix: Number(checked.expiryUnix) };
}
