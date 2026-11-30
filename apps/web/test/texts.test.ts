import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { pauseText, refundApprovalText, sessionText } from "../src/features/console/approvalText.js";

const vectors = JSON.parse(readFileSync(new URL("../../contracts/test/vectors/texts.json", import.meta.url), "utf8"));

describe("signed texts", () => {
  it("approval texts match the shared vectors", () => {
    for (const v of vectors.approve) {
      expect(refundApprovalText({ vault: vectors.vault, orderId: BigInt(v.orderId), amountWei: BigInt(v.amount), payer: v.payer, nonce: v.nonce, expiry: v.expiry })).toBe(v.text);
    }
  });

  it("pause texts match the shared vectors", () => {
    for (const v of vectors.pause) expect(pauseText({ vault: vectors.vault, paused: v.paused, nonce: v.nonce, expiry: v.expiry })).toBe(v.text);
  });

  it("session texts match the shared vectors", () => {
    for (const v of vectors.session) expect(sessionText({ vault: vectors.vault, customer: v.customer, nonce: v.nonce, expiry: v.expiry })).toBe(v.text);
  });
});
