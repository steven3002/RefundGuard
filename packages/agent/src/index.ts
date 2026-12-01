import { formatQor } from "bowline/agent";
import { keccak256, stringToHex, type Hex } from "viem";

import { agentAddresses, agentCall, ensureDeployment, refundAsAgent } from "./chain/actions.js";
import { WEI_PER_UQOR, readOpenRequests, readOrder, readOrders, readPaused, readRule } from "./chain/orders.js";
import { spentTodayUqor, startOfUtcDay } from "./chain/spent.js";
import { checkDecision, looksLikeInstruction, nothingRefundable, type Outcome, type TurnFacts } from "./checks/refundChecks.js";
import type { AgentConfig, Hex20 } from "./config.js";
import { ModelUnavailable, callModel, type ModelUsage } from "./decide/callModel.js";
import { buildMessages } from "./decide/prompt.js";
import type { Decision } from "./decide/schema.js";
import { limits, serialized } from "./limits.js";
import { DECISION_CODES, REPLIES, chainRefusalReply, overCapReply, refundedReply, refusalReply, type RefusalReason } from "./replies.js";
import { checkSession, type SignedText } from "./session.js";

export { ConfigError, loadConfig, type AgentConfig } from "./config.js";
export { SessionError, SessionUnavailable, checkSession, type Session, type SignedText } from "./session.js";
export { InstructionRefused, InstructionUnavailable, relayApproval, relayPause } from "./chain/instructions.js";
export { DeploymentMismatch } from "./chain/deployment.js";
export { agentStatus } from "./chain/orders.js";
export { REPLIES } from "./replies.js";

export const MAX_MESSAGE_CHARS = 500;
export const MAX_TURNS_PER_SESSION = 20;

/** Whether a call to a route that needs no session (approve, instruct, status) may go ahead. */
export function routeAllowed(): boolean {
  return limits.routes.take("*");
}

export interface TurnResult {
  reply: string;
  action: Outcome["kind"] | "refused";
  orderId?: number | null;
  txHash?: string;
  decisionTx?: string;
  model?: string;
  usage?: ModelUsage;
}

interface Ctx {
  config: AgentConfig;
  customer: Hex20;
  reasonHash: Hex;
}

/** Turns used per session, bounded: an entry goes when its session has expired. */
const sessionTurns = new Map<string, { used: number; expiryUnix: number }>();
/** After the chain says the daily cap is reached, no refund is sent until this time (ms). */
let dailyLimitUntilMs = 0;

/** Forgets what this instance has counted (tests). */
export function resetTurnState(): void {
  sessionTurns.clear();
  dailyLimitUntilMs = 0;
}

function countTurn(id: string, expiryUnix: number): number {
  if (sessionTurns.size > 5_000) {
    const now = Date.now() / 1000;
    for (const [k, v] of sessionTurns) if (v.expiryUnix < now) sessionTurns.delete(k);
  }
  const entry = sessionTurns.get(id) ?? { used: 0, expiryUnix };
  entry.used += 1;
  sessionTurns.set(id, entry);
  return entry.used;
}

function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event: `refundguard.${event}`, ...fields }));
}

function hashOf(value: unknown): Hex {
  return keccak256(stringToHex(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
}

/**
 * Records a refusal on chain. Every record costs the agent account a fee, so a customer and all
 * customers together get a small hourly allowance; past it the refusal is still answered, just not
 * recorded. A failure to record never changes the customer's answer.
 */
async function record(ctx: Ctx, orderId: number | null, reason: RefusalReason, detail: unknown): Promise<string | undefined> {
  if (!limits.customerRecords.take(ctx.customer) || !limits.records.take("*")) {
    log("record_skipped", { reason });
    return undefined;
  }
  try {
    const { txHash } = await serialized(() => agentCall(ctx.config, "recordDecision", [BigInt(orderId ?? 0), DECISION_CODES[reason], hashOf({ reason, detail })]));
    return txHash;
  } catch (err) {
    log("record_failed", { reason, error: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}

async function refuse(ctx: Ctx, reason: RefusalReason, orderId: number | null, detail: unknown, extra: Partial<TurnResult> = {}): Promise<TurnResult> {
  return { reply: refusalReply(reason, ctx.config.refundWindowDays), action: "refused", orderId, decisionTx: await record(ctx, orderId, reason, detail), ...extra };
}

/** Each chain transaction the agent sends for a customer comes out of a per-customer and a shared hourly allowance. */
function mayTransact(ctx: Ctx): boolean {
  return limits.customerRefunds.take(ctx.customer) && limits.refunds.take("*");
}

/** One chat turn (flow 4.4): session, chain facts, one model call, code checks, then the chain action. */
export async function chatTurn(config: AgentConfig, input: { session: SignedText; message: unknown }): Promise<TurnResult> {
  const session = await checkSession(config, input.session);
  await ensureDeployment(config);
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_CHARS) return { reply: `Please write a message of 1 to ${MAX_MESSAGE_CHARS} characters.`, action: "clarify" };
  if (!limits.customerTurns.take(session.customer)) return { reply: REPLIES.tooFast, action: "clarify" };
  if (countTurn(session.id, session.expiryUnix) > MAX_TURNS_PER_SESSION) return { reply: REPLIES.turnLimit, action: "clarify" };

  const [paused, orders, rule] = await Promise.all([readPaused(config), readOrders(config, session.customer), readRule(config)]);
  const ctx: Ctx = { config, customer: session.customer, reasonHash: keccak256(stringToHex(message)) };
  const reasonHash = ctx.reasonHash;
  // A customer with no orders costs nothing: no model call and nothing recorded on chain.
  if (orders.length === 0) return { reply: refusalReply("not_your_order", config.refundWindowDays), action: "refused", orderId: null };
  if (paused) return refuse(ctx, "paused", null, { reasonHash });
  if (looksLikeInstruction(message)) return refuse(ctx, "instruction", null, { reasonHash });

  const now = Math.floor(Date.now() / 1000);
  const nothing = nothingRefundable(orders, { refundWindowDays: config.refundWindowDays, nowUnix: now });
  if (nothing) return refuse(ctx, nothing, null, { reasonHash });
  if (!limits.modelCalls.take("*")) return { reply: REPLIES.unavailable, action: "refused", orderId: null };

  const capWei = (rule?.perTxUqor ?? 0n) * WEI_PER_UQOR;
  const messages = buildMessages({
    today: new Date(now * 1000).toISOString(),
    policy: { perRefundCapQor: formatQor(rule?.perTxUqor ?? 0n), refundWindowDays: config.refundWindowDays },
    orders: orders.map((o) => ({
      orderId: o.orderId,
      itemId: o.itemId,
      paidQor: formatQor(o.amountWei / WEI_PER_UQOR),
      refundableQor: formatQor((o.amountWei - o.refundedWei) / WEI_PER_UQOR),
      paidAt: new Date(o.paidAtUnix * 1000).toISOString(),
    })),
    message,
  });

  let answer;
  try {
    answer = await callModel(config.ai, messages);
  } catch (err) {
    if (!(err instanceof ModelUnavailable)) throw err;
    log("model_unavailable", { status: err.status, error: err.message });
    return refuse(ctx, "unavailable", null, { reasonHash, error: err.message });
  }
  log("model", { model: answer.model, finishReason: answer.finishReason, usage: answer.usage, ms: answer.ms, decision: answer.decision });
  const meta = { model: answer.model, usage: answer.usage };

  const facts: TurnFacts = { message, orders, paused, perRefundCapWei: capWei, refundWindowDays: config.refundWindowDays, nowUnix: now };
  const outcome = checkDecision(answer.decision, facts);
  switch (outcome.kind) {
    case "clarify":
      return { reply: REPLIES.clarify, action: "clarify", ...meta };
    case "refuse":
      return refuse(ctx, outcome.reason, outcome.orderId, { decision: answer.decision }, meta);
    case "escalate":
      return serialized(() => escalate(ctx, outcome, rule?.perTxUqor ?? 0n, meta));
    case "refund": {
      const paid = await serialized(() => payRefund(ctx, outcome, answer.decision, facts, rule?.dailyUqor ?? 0n, meta));
      if (paid.record) paid.result.decisionTx = await record(ctx, paid.result.orderId ?? null, paid.record.reason, paid.record.detail);
      return paid.result;
    }
  }
}

type Meta = { model: string; usage: ModelUsage };

async function escalate(ctx: Ctx, outcome: Extract<Outcome, { kind: "escalate" }>, capUqor: bigint, meta: Meta): Promise<TurnResult> {
  const open = await readOpenRequests(ctx.config);
  if (open.some((r) => r.orderId === outcome.orderId)) return { reply: REPLIES.alreadyRequested, action: "escalate", orderId: outcome.orderId, ...meta };
  if (!mayTransact(ctx)) return { reply: REPLIES.unavailable, action: "refused", orderId: outcome.orderId, ...meta };
  const { txHash } = await agentCall(ctx.config, "requestApproval", [BigInt(outcome.orderId), outcome.amountWei, ctx.reasonHash]);
  return { reply: outcome.overCap ? overCapReply(capUqor) : REPLIES.escalated, action: "escalate", orderId: outcome.orderId, txHash, ...meta };
}

/**
 * Sends one instant refund, alone in the queue: the order is read again first (a request that was
 * waiting behind another for the same order sees the refund already made), and the day's cap is checked
 * against the chain's own record before a fee is spent on a refund the chain would refuse.
 */
async function payRefund(
  ctx: Ctx,
  outcome: Extract<Outcome, { kind: "refund" }>,
  decision: Decision,
  facts: TurnFacts,
  dailyCapUqor: bigint,
  meta: Meta,
): Promise<{ result: TurnResult; record?: { reason: RefusalReason; detail: unknown } }> {
  const { config } = ctx;
  const orderId = outcome.orderId;
  const fresh = await readOrder(config, orderId);
  const again = checkDecision(decision, { ...facts, orders: facts.orders.map((o) => (o.orderId === orderId ? fresh : o)) });
  if (again.kind === "refuse") return { result: { reply: refusalReply(again.reason, config.refundWindowDays), action: "refused", orderId, ...meta }, record: { reason: again.reason, detail: { decision } } };
  if (again.kind !== "refund") return { result: { reply: REPLIES.unavailable, action: "refused", orderId, ...meta } };
  const amountWei = again.amountWei;

  const nowMs = Date.now();
  if (nowMs < dailyLimitUntilMs) return { result: { reply: REPLIES.dailyLimit, action: "refused", orderId, ...meta } };
  try {
    const spent = await spentTodayUqor({ rest: config.rest, agentCosmos: (await agentAddresses(config)).cosmos, vault: config.vault, nowMs });
    if (spent + amountWei / WEI_PER_UQOR > dailyCapUqor) return { result: { reply: REPLIES.dailyLimit, action: "refused", orderId, ...meta } };
  } catch (err) {
    log("spent_unreadable", { error: err instanceof Error ? err.message : String(err) });
    return { result: { reply: REPLIES.unavailable, action: "refused", orderId, ...meta } };
  }
  if (!mayTransact(ctx)) return { result: { reply: REPLIES.unavailable, action: "refused", orderId, ...meta } };

  let result;
  try {
    result = await refundAsAgent(config, orderId, amountWei);
  } catch (err) {
    log("execution_failed", { error: err instanceof Error ? err.message : String(err) });
    return { result: { reply: REPLIES.unavailable, action: "refused", orderId, ...meta }, record: { reason: "chain_refused", detail: { error: err instanceof Error ? err.message : String(err) } } };
  }
  log("execution", { txHash: result.txHash, success: result.success, reason: result.chainReason });
  if (result.success) return { result: { reply: refundedReply(amountWei / WEI_PER_UQOR), action: "refund", orderId, txHash: result.txHash, ...meta } };
  if (result.error?.kind === "limit") dailyLimitUntilMs = startOfUtcDay(nowMs) + 86_400_000;
  return {
    result: { reply: chainRefusalReply(result.error?.kind), action: "refused", orderId, txHash: result.txHash, ...meta },
    record: { reason: "chain_refused", detail: { txHash: result.txHash, reason: result.chainReason } },
  };
}
