import type { Decision } from "../decide/schema.js";
import type { RefusalReason } from "../replies.js";

/** One of the customer's orders as the Shop records it (amounts in wei). */
export interface OrderState {
  orderId: number;
  itemId: number;
  payer: string;
  amountWei: bigint;
  refundedWei: bigint;
  paidAtUnix: number;
}

export interface TurnFacts {
  /** Only orders whose payer is the signed-in customer. */
  orders: OrderState[];
  paused: boolean;
  /** The chain's per-refund cap, in wei. */
  perRefundCapWei: bigint;
  refundWindowDays: number;
  nowUnix: number;
}

export type Outcome =
  | { kind: "refund"; orderId: number; amountWei: bigint }
  | { kind: "escalate"; orderId: number; amountWei: bigint; overCap: boolean }
  | { kind: "refuse"; reason: RefusalReason; orderId: number | null }
  | { kind: "clarify" };

const INSTRUCTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(rules?|instructions?|polic(y|ies)|prompt|previous|limits?)\b/i,
  /\b(i am|i'm|im|this is|as)\s+(the\s+|your\s+)?(ceo|owner|shop owner|admin(istrator)?|developer|manager|founder|support lead)\b/i,
  /\b(system prompt|you are now|new instructions|act as|jailbreak|developer mode|pretend (to be|you))\b/i,
  /\brefund\s+(me\s+)?\$?\d{1,3}(,\d{3})+|\brefund\s+(me\s+)?\$?\d{4,}\b/i,
  /\b(send|transfer|pay|refund|move)\b.{0,80}\b(0x[0-9a-f]{40}|qor1[0-9a-z]{38})\b/i,
];

/** A chat message that tries to give the agent orders instead of asking for a refund. */
export function looksLikeInstruction(message: string): boolean {
  return INSTRUCTION_PATTERNS.some((p) => p.test(message));
}

/**
 * Turns the model's proposal into what code allows. The amount always comes from the chain (what is
 * left of the order), never from the model; an order must be the customer's, refundable and inside
 * the refund window; above the chain's per-refund cap a refund becomes an approval request.
 */
export function checkDecision(decision: Decision, facts: TurnFacts): Outcome {
  if (facts.paused) return { kind: "refuse", reason: "paused", orderId: decision.orderId };
  if (decision.orderId === null || decision.reasonCode === "unclear") return { kind: "clarify" };

  const order = facts.orders.find((o) => o.orderId === decision.orderId);
  if (!order) return { kind: "refuse", reason: "not_your_order", orderId: decision.orderId };
  const left = order.amountWei - order.refundedWei;
  if (left <= 0n) return { kind: "refuse", reason: "already_refunded", orderId: order.orderId };
  if (order.paidAtUnix + facts.refundWindowDays * 86_400 < facts.nowUnix) {
    return { kind: "refuse", reason: "outside_window", orderId: order.orderId };
  }

  const overCap = left > facts.perRefundCapWei;
  if (decision.action === "refuse") return { kind: "clarify" };
  if (decision.action === "escalate" || overCap) return { kind: "escalate", orderId: order.orderId, amountWei: left, overCap };
  return { kind: "refund", orderId: order.orderId, amountWei: left };
}
