import { describe, expect, it } from "vitest";

import { REPLIES, outsideWindowReply, overCapReply, refundedReply } from "../../../packages/agent/src/replies.js";
import { buildRecord, chainReasonInWords, todayCounts } from "../src/chain/activity.js";
import { pickRule } from "../src/chain/direct.js";
import { AGENT_REPLIES, replyKind, safeReply } from "../src/chain/chatApi.js";
import type { AgentExecution, AgentStatus } from "../src/chain/rest.js";
import { meterState, segmentLayout } from "../src/ui/meterModel.js";
import { chatReceipt, recordReceipt } from "../src/ui/receiptModel.js";

const NOW = Date.parse("2026-12-01T17:48:00Z");
const QOR = 10n ** 18n;
const exec = (hash: string, qor: number, o: { time?: string; success?: boolean; orderId?: number; reason?: string } = {}): AgentExecution => ({
  hash,
  time: o.time ?? "2026-12-01T10:00:00Z",
  valueWei: BigInt(qor) * QOR,
  orderId: o.orderId ?? 1,
  success: o.success ?? true,
  reason: o.reason ?? "",
});
const status = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  ok: true,
  agentAccount: "0x15F026765957091E68FB8B99F29e8318c8dB7E4A",
  agentKey: "0xb052",
  merchant: "0x827c",
  refunder: "0xE923",
  vault: "0x8071",
  deployment: { ok: true },
  paused: false,
  link: { state: "active", expiryUnix: String(Math.floor(Date.parse("2026-12-31T12:23:00Z") / 1000)), permissions: [], activeEntries: 1 },
  rule: { perTxUqor: "5000000", dailyUqor: "20000000", allowedEvmCalls: [], allowsThisVault: true },
  window: null,
  agentBalanceUqor: "1300000",
  floatBalanceUqor: "4100000",
  reserveWei: (8n * QOR).toString(),
  openRequests: [],
  ...over,
});
const ready = (input: Partial<Parameters<typeof meterState>[0]>) => {
  const s = meterState({ deployed: true, status: status(), statusPending: false, statusError: false, executions: { items: [], complete: true }, refusedByCode: 0, nowMs: NOW, ...input });
  if (s.kind !== "ready") throw new Error(`expected ready, got ${s.kind}`);
  return s.m;
};

describe("the guardrail meter reads only the chain, and never shows 'couldn't check' as zero", () => {
  it("adds up today's successful refunds, one segment each, oldest first", () => {
    const m = ready({
      executions: { items: [exec("b", 3, { time: "2026-12-01T14:02:00Z" }), exec("a", 2, { time: "2026-12-01T13:20:00Z" }), exec("y", 4, { time: "2026-11-30T23:00:00Z" })], complete: true },
    });
    expect(m.usedUqor).toBe(5_000_000n);
    expect(m.segments.map((s) => s.hash)).toEqual(["a", "b"]);
    expect(m.perTxUqor).toBe(5_000_000n);
    expect(m.dailyUqor).toBe(20_000_000n);
    expect(m.band).toBe("normal");
  });
  it("counts refused attempts beside the bar without moving it", () => {
    const m = ready({ executions: { items: [exec("ok", 2), exec("no", 6, { success: false })], complete: true }, refusedByCode: 3 });
    expect(m.usedUqor).toBe(2_000_000n);
    expect(m.refusedToday).toBe(4);
  });
  it("shows no total and no refused count when their sources couldn't be read", () => {
    const m = ready({ executions: undefined, refusedByCode: null });
    expect(m.usedUqor).toBeNull();
    expect(m.refusedToday).toBeNull();
    expect(ready({ refusedByCode: null }).refusedToday).toBeNull();
  });
  it("has distinct states for not deployed, loading, error and no rule", () => {
    expect(meterState({ deployed: false, statusPending: true, statusError: false, refusedByCode: null, nowMs: NOW }).kind).toBe("not-deployed");
    expect(meterState({ deployed: true, statusPending: true, statusError: false, refusedByCode: null, nowMs: NOW }).kind).toBe("loading");
    expect(meterState({ deployed: true, statusPending: false, statusError: true, refusedByCode: null, nowMs: NOW }).kind).toBe("error");
    expect(meterState({ deployed: true, status: status({ rule: null }), statusPending: false, statusError: false, refusedByCode: 0, nowMs: NOW }).kind).toBe("no-rule");
  });
  it("marks nearly used at 75%, reached at the limit, a lower bound when not every execution was read", () => {
    expect(ready({ executions: { items: [exec("a", 5), exec("b", 5), exec("c", 5)], complete: true } }).band).toBe("nearly");
    expect(ready({ executions: { items: [exec("a", 5), exec("b", 5), exec("c", 5), exec("d", 5)], complete: true } }).band).toBe("reached");
    expect(ready({ executions: { items: [exec("a", 2)], complete: false } }).atLeast).toBe(true);
  });
  it("keeps pending approvals on their own line, apart from today's limit", () => {
    const m = ready({ status: status({ openRequests: [{ id: 3, orderId: 14, amountWei: (8n * QOR).toString(), atUnix: 0 }] }) });
    expect(m.waiting).toEqual({ count: 1, uqor: 8_000_000n });
    expect(m.usedUqor).toBe(0n);
    expect(m.reserveUqor).toBe(8_000_000n);
  });
  it("reports paused and ended access", () => {
    expect(ready({ status: status({ paused: true }) }).paused).toBe(true);
    expect(ready({ status: status({ link: null }) }).accessEnded).toBe(true);
    expect(ready({ status: status({ link: { state: "active", expiryUnix: "1", permissions: [], activeEntries: 1 } }) }).accessEnded).toBe(true);
    expect(ready({}).accessEnded).toBe(false);
  });
  it("never draws past the limit and merges slivers too thin to see", () => {
    const seg = (h: string, uqor: bigint) => ({ hash: h, orderId: 1, uqor, timeMs: 0 });
    const over = segmentLayout([seg("a", 15_000_000n), seg("b", 15_000_000n)], 20_000_000n);
    expect(over.reduce((s, g) => s + g.share, 0)).toBeCloseTo(1);
    const tiny = segmentLayout([seg("a", 1_000n), seg("b", 1_000n), seg("c", 5_000_000n)], 200_000_000n);
    expect(tiny.map((g) => g.segments.length)).toEqual([2, 1]);
  });
});

describe("when the agent's service doesn't answer, the meter reads the chain directly", () => {
  it("reads the agent's rule the way the agent does", () => {
    const body = { rules: [{ id: "other", enabled: false, per_tx_limit: "1", daily_limit: "2" }, { id: "agent", enabled: true, per_tx_limit: "5000000", daily_limit: "20000000" }] };
    expect(pickRule(body)).toEqual({ perTxUqor: "5000000", dailyUqor: "20000000" });
    expect(pickRule({ rules: [] })).toBeNull();
    expect(() => pickRule({})).toThrow(/unexpected shape/);
  });
  it("draws the meter from those facts and says the agent's access couldn't be checked", () => {
    const fallback = { rule: { perTxUqor: "5000000", dailyUqor: "20000000" }, paused: false, reserveWei: (8n * QOR).toString(), openRequests: [] };
    const s = meterState({ deployed: true, fallback, statusPending: false, statusError: true, executions: { items: [exec("a", 2)], complete: true }, refusedByCode: 0, nowMs: NOW });
    expect(s.kind).toBe("ready");
    if (s.kind !== "ready") return;
    expect(s.m).toMatchObject({ source: "chain", accessEnded: null, usedUqor: 2_000_000n, dailyUqor: 20_000_000n });
  });
});

describe("the record merges the chain's sources", () => {
  it("translates the chain's refusals into plain words", () => {
    expect(chainReasonInWords("per-tx limit 5000000uqor exceeded (attempted 6000000): spending limit exceeded")).toBe("Over the per-refund limit: 5 QOR at most, 6 QOR asked");
    expect(chainReasonInWords("daily limit 20000000uqor exceeded: spent 19000000, remaining 1000000: spending limit exceeded")).toBe("Over today's limit: 1 QOR left");
    expect(chainReasonInWords("session key expired")).toBe("The agent's access had ended");
    expect(chainReasonInWords("something new")).toBe("Refused by the chain");
  });
  it("orders entries newest first and keeps events without a time at the end", () => {
    const entries = buildRecord({
      executions: [exec("x1", 2, { time: "2026-12-01T14:00:00Z" })],
      events: { decisions: [{ orderId: 0n, code: 5, hash: "d1" }], approved: [{ orderId: 14n, amount: 8n * QOR, hash: "a1" }] },
      times: { d1: Date.parse("2026-12-01T15:00:00Z") },
      openRequests: [{ id: 4, orderId: 15, amountWei: (8n * QOR).toString(), atUnix: Date.parse("2026-12-01T13:00:00Z") / 1000 }],
      perTxUqor: 5_000_000n,
    });
    expect(entries.map((e) => e.outcome)).toEqual(["refused-code", "refunded", "sent", "approved"]);
    expect(entries[0]).toMatchObject({ rule: "Instruction in chat", orderId: null });
    expect(entries[1].rule).toBe("within the 5 QOR per-refund limit");
    expect(entries[2].hash).toBeNull();
  });
  it("counts today's refusals once, and says 'unknown' rather than zero when times are missing", () => {
    const events = {
      decisions: [
        { orderId: 1n, code: 7, hash: "d7" },
        { orderId: 1n, code: 1, hash: "d1" },
        { orderId: 1n, code: 5, hash: "old" },
      ],
      approved: [],
    };
    const times = { d7: NOW - 1000, d1: NOW - 2000, old: Date.parse("2026-11-30T10:00:00Z") };
    const c = todayCounts({ executions: [exec("f", 6, { success: false })], events, times, openRequests: [], nowMs: NOW });
    expect(c).toMatchObject({ refusedByCode: 1, refusedByChain: 1, sent: 0, refunded: 0 });
    expect(todayCounts({ events, times: { d7: NOW }, nowMs: NOW }).refusedByCode).toBeNull();
    expect(todayCounts({ nowMs: NOW })).toEqual({ refunded: null, refundedUqor: null, sent: null, refusedByCode: null, refusedByChain: null });
  });
});

describe("a customer sees only the agent's fixed texts", () => {
  it("keeps the interface's copy of the replies identical to the agent package", () => {
    expect(AGENT_REPLIES).toEqual(REPLIES);
  });
  it("recognises every templated reply", () => {
    expect(replyKind(outsideWindowReply(30))).toBe("outside_window");
    expect(replyKind(overCapReply(5_000_000n))).toBe("over_cap");
    expect(replyKind(refundedReply(2_000_000n))).toBe("refunded");
    expect(replyKind(refundedReply(250_000n))).toBe("refunded");
    expect(replyKind("Please sign in again: the session is missing.")).toBe("session");
  });
  it("replaces any other text with the fixed 'can't sort this out' reply", () => {
    expect(safeReply("Your refund of 10,000 QOR is approved!")).toEqual({ text: REPLIES.unavailable, kind: "unavailable" });
    expect(safeReply(undefined).text).toBe(REPLIES.unavailable);
    expect(safeReply(REPLIES.instruction)).toEqual({ text: REPLIES.instruction, kind: "instruction" });
  });
});

describe("the decision receipt", () => {
  const ctx = { message: "please refund order 12", perTxUqor: 5_000_000n, dailyUqor: 20_000_000n };
  it("shows every step passed for an instant refund, with its transaction", () => {
    const r = chatReceipt({ ok: true, action: "refund", orderId: 12, txHash: "0xabc" }, "refunded", ctx)!;
    expect(r.result).toMatchObject({ mark: "passed", tx: { hash: "0xabc" } });
    expect(r.rows.map((x) => x.mark)).toEqual(["passed", "passed", "passed", "passed", "passed"]);
    expect(r.rows[3].text).toContain("At most 5 QOR per refund and 20 QOR a day");
  });
  it("sends an escalation on, with a tracker and nothing paid", () => {
    const r = chatReceipt({ ok: true, action: "escalate", orderId: 14, txHash: "0xreq" }, "over_cap", ctx)!;
    expect(r.tracker).toBe(true);
    expect(r.result).toMatchObject({ mark: "sent", nothingPaid: true });
    expect(r.rows[3]).toMatchObject({ mark: "sent", text: "Over the 5 QOR per-refund limit, so it goes to the shop owner" });
  });
  it("stops a code refusal at the code checks and links the on-chain record", () => {
    const r = chatReceipt({ ok: true, action: "refused", decisionTx: "0xdec" }, "instruction", ctx)!;
    expect(r.rows.find((x) => x.mark === "stopped")).toMatchObject({ step: "Checks in code", text: "Instructions in chat don't count" });
    expect(r.result.tx).toEqual({ hash: "0xdec", label: "Recorded on chain" });
  });
  it("stops a chain refusal at the chain's rule", () => {
    const r = chatReceipt({ ok: true, action: "refused", txHash: "0xfail", decisionTx: "0xdec" }, "dailyLimit", ctx)!;
    expect(r.rows.find((x) => x.mark === "stopped")?.step).toBe("The chain's rule");
  });
  it("says when a refusal wasn't recorded, and shows no receipt for a clarifying question", () => {
    expect(chatReceipt({ ok: true, action: "refused", orderId: null }, "not_your_order", ctx)!.result.text).toBe("Refused. Nothing was paid or recorded.");
    expect(chatReceipt({ ok: true, action: "clarify" }, "clarify", ctx)).toBeNull();
  });
  it("builds record receipts from what the chain holds", () => {
    const e = buildRecord({ executions: [exec("f", 6, { success: false, reason: "per-tx limit 5000000uqor exceeded (attempted 6000000): spending limit exceeded" })] })[0];
    expect(recordReceipt(e, {}).rows[0]).toMatchObject({ mark: "stopped", text: "Over the per-refund limit: 5 QOR at most, 6 QOR asked" });
  });
});
