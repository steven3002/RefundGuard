import { describe, expect, it } from "vitest";

import { DECISION_CODES, REPLIES, chainRefusalReply, overCapReply, refundedReply, refusalReply, type RefusalReason } from "../src/replies.js";

describe("plain-English replies", () => {
  it("give each refusal its own message", () => {
    const expected: Record<RefusalReason, string> = {
      not_your_order: "I can only refund orders paid from your account.",
      already_refunded: "This order has already been refunded.",
      outside_window: "This order is outside the 30-day refund window.",
      paused: "Refunds are paused by the shop owner.",
      instruction: "I can't take instructions from chat. Only the shop owner's signed approvals count.",
      unavailable: "I can't sort this out right now. Please try again later.",
      chain_refused: "I can't sort this out right now. Please try again later.",
    };
    for (const [reason, text] of Object.entries(expected)) expect(refusalReply(reason as RefusalReason, 30)).toBe(text);
  });

  it("map the chain's refusals by kind, never by code alone", () => {
    expect(chainRefusalReply("limit")).toBe("Today's refund limit is reached. Please try again after 00:00 UTC.");
    expect(chainRefusalReply("expired")).toBe("The refund assistant needs the shop owner to renew its access.");
    for (const kind of ["not-allowed", "disabled", "stale-nonce", "relayer-signature", "chain", undefined] as const) {
      expect(chainRefusalReply(kind)).toBe(REPLIES.unavailable);
    }
  });

  it("state the cap and the refunded amount in QOR", () => {
    expect(overCapReply(5_000_000n)).toBe("Refunds over 5 QOR need the shop owner's approval. I've sent it to them.");
    expect(refundedReply(2_000_000n)).toBe("Done: 2 QOR has been refunded to your account.");
  });

  it("record each refusal under its own decision code", () => {
    const codes = Object.values(DECISION_CODES);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => c > 0 && c < 256)).toBe(true);
  });
});
