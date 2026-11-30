import { approvalText } from "bowline";

export const APP = "refundguard-v1";

/** A random 128-bit nonce as decimal; the vault refuses any nonce it has seen. */
export function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return BigInt(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`).toString();
}

export function expiryIn(seconds: number, nowMs = Date.now()): string {
  return String(Math.floor(nowMs / 1000) + seconds);
}

/** `refundguard-v1|approve|9800|<vault>|<orderId>|<amount>|<payer>|<nonce>|<expiry>`, as RefundVault rebuilds it. */
export function refundApprovalText(a: { vault: string; orderId: bigint | number; amountWei: bigint; payer: string; nonce: string; expiry: string }): string {
  return approvalText(APP, "approve", [
    { kind: "address", value: a.vault },
    { kind: "uint256", value: a.orderId },
    { kind: "uint256", value: a.amountWei },
    { kind: "address", value: a.payer },
    { kind: "uint256", value: a.nonce },
    { kind: "uint256", value: a.expiry },
  ]);
}

/** `refundguard-v1|pause|9800|<vault>|<1 or 0>|<nonce>|<expiry>`. */
export function pauseText(a: { vault: string; paused: boolean; nonce: string; expiry: string }): string {
  return approvalText(APP, "pause", [{ kind: "address", value: a.vault }, a.paused ? "1" : "0", { kind: "uint256", value: a.nonce }, { kind: "uint256", value: a.expiry }]);
}

/** `refundguard-v1|session|9800|<vault>|<customer>|<nonce>|<expiry>`, signed once per chat session. */
export function sessionText(a: { vault: string; customer: string; nonce: string; expiry: string }): string {
  return approvalText(APP, "session", [
    { kind: "address", value: a.vault },
    { kind: "address", value: a.customer },
    { kind: "uint256", value: a.nonce },
    { kind: "uint256", value: a.expiry },
  ]);
}
