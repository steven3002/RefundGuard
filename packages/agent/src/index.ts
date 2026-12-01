import { formatQor } from "bowline/agent";
import { keccak256, stringToHex, type Hex } from "viem";

import { checkDecision, looksLikeInstruction, type Outcome } from "./checks/refundChecks.js";
import { agentCall, refundAsAgent } from "./chain/actions.js";
import { WEI_PER_UQOR, readOpenRequests, readOrders, readPaused, readRule } from "./chain/orders.js";
import type { AgentConfig } from "./config.js";
import { ModelUnavailable, callModel, type ModelUsage } from "./decide/callModel.js";
import { buildMessages } from "./decide/prompt.js";
import { DECISION_CODES, REPLIES, chainRefusalReply, overCapReply, refundedReply, refusalReply, type RefusalReason } from "./replies.js";
import { checkSession, type SignedText } from "./session.js";

export { ConfigError, loadConfig, type AgentConfig } from "./config.js";
export { SessionError, checkSession, type Session, type SignedText } from "./session.js";
export { InstructionRefused, relayApproval, relayPause } from "./chain/instructions.js";
export { agentStatus } from "./chain/orders.js";
export { REPLIES } from "./replies.js";

export const MAX_MESSAGE_CHARS = 500;
export const MAX_TURNS_PER_SESSION = 20;

export interface TurnResult {
  reply: string;
  action: Outcome["kind"] | "refused";
  orderId?: number | null;
  txHash?: string;
  decisionTx?: string;
  model?: string;
  usage?: ModelUsage;
}

const turns = new Map<string, number>();

function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event: `refundguard.${event}`, ...fields }));
}

function hashOf(value: unknown): Hex {
  return keccak256(stringToHex(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
}

/** Records a refusal on chain; a failure to record never changes the customer's answer. */
async function record(config: AgentConfig, orderId: number | null, reason: RefusalReason, detail: unknown): Promise<string | undefined> {
  try {
    const { txHash } = await agentCall(config, "recordDecision", [BigInt(orderId ?? 0), DECISION_CODES[reason], hashOf({ reason, detail })]);
    return txHash;
  } catch (err) {
    log("record_failed", { reason, error: err instanceof Error ? err.message : String(err) });
    return undefined;
  }
}

async function refuse(config: AgentConfig, reason: RefusalReason, orderId: number | null, detail: unknown, extra: Partial<TurnResult> = {}): Promise<TurnResult> {
  return { reply: refusalReply(reason, config.refundWindowDays), action: "refused", orderId, decisionTx: await record(config, orderId, reason, detail), ...extra };
}

/** One chat turn (flow 4.4): session, chain facts, one model call, code checks, then the chain action. */
export async function chatTurn(config: AgentConfig, input: { session: SignedText; message: unknown }): Promise<TurnResult> {
  const session = await checkSession(config, input.session);
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_CHARS) return { reply: `Please write a message of 1 to ${MAX_MESSAGE_CHARS} characters.`, action: "clarify" };
  const used = (turns.get(session.id) ?? 0) + 1;
  if (used > MAX_TURNS_PER_SESSION) return { reply: REPLIES.turnLimit, action: "clarify" };
  turns.set(session.id, used);

  const [paused, orders, rule] = await Promise.all([readPaused(config), readOrders(config, session.customer), readRule(config)]);
  const reasonHash = keccak256(stringToHex(message));
  if (paused) return refuse(config, "paused", null, { reasonHash });
  if (looksLikeInstruction(message)) return refuse(config, "instruction", null, { reasonHash });
  if (orders.length === 0) return refuse(config, "not_your_order", null, { reasonHash });

  const capWei = (rule?.perTxUqor ?? 0n) * WEI_PER_UQOR;
  const now = Math.floor(Date.now() / 1000);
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
    return refuse(config, "unavailable", null, { reasonHash, error: err.message });
  }
  log("model", { model: answer.model, finishReason: answer.finishReason, usage: answer.usage, ms: answer.ms, decision: answer.decision });
  const meta = { model: answer.model, usage: answer.usage };

  const outcome = checkDecision(answer.decision, { orders, paused, perRefundCapWei: capWei, refundWindowDays: config.refundWindowDays, nowUnix: now });
  switch (outcome.kind) {
    case "clarify":
      return { reply: answer.decision.reasonCode === "unclear" ? answer.decision.reply : REPLIES.clarify, action: "clarify", ...meta };
    case "refuse":
      return refuse(config, outcome.reason, outcome.orderId, { decision: answer.decision }, meta);
    case "escalate": {
      const open = await readOpenRequests(config);
      if (open.some((r) => r.orderId === outcome.orderId)) return { reply: REPLIES.alreadyRequested, action: "escalate", orderId: outcome.orderId, ...meta };
      const { txHash } = await agentCall(config, "requestApproval", [BigInt(outcome.orderId), outcome.amountWei, reasonHash]);
      const reply = outcome.overCap ? overCapReply(rule?.perTxUqor ?? 0n) : REPLIES.escalated;
      return { reply, action: "escalate", orderId: outcome.orderId, txHash, ...meta };
    }
    case "refund": {
      let result;
      try {
        result = await refundAsAgent(config, outcome.orderId, outcome.amountWei);
      } catch (err) {
        log("execution_failed", { error: err instanceof Error ? err.message : String(err) });
        const decisionTx = await record(config, outcome.orderId, "chain_refused", { error: err instanceof Error ? err.message : String(err) });
        return { reply: REPLIES.unavailable, action: "refused", orderId: outcome.orderId, decisionTx, ...meta };
      }
      log("execution", { txHash: result.txHash, success: result.success, reason: result.chainReason });
      if (result.success) {
        return { reply: refundedReply(outcome.amountWei / WEI_PER_UQOR), action: "refund", orderId: outcome.orderId, txHash: result.txHash, ...meta };
      }
      const decisionTx = await record(config, outcome.orderId, "chain_refused", { txHash: result.txHash, reason: result.chainReason });
      return { reply: chainRefusalReply(result.error?.kind), action: "refused", orderId: outcome.orderId, txHash: result.txHash, decisionTx, ...meta };
    }
  }
}
