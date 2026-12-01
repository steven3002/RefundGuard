import { formatQor, type AgentErrorKind } from "bowline/agent";

/** Why the agent did not pay; each maps to a reply and to the code recorded on chain. */
export type RefusalReason = "not_your_order" | "already_refunded" | "outside_window" | "paused" | "instruction" | "unavailable" | "chain_refused";

/** The `code` of the vault's `Decision` event for each refusal. */
export const DECISION_CODES: Record<RefusalReason, number> = {
  not_your_order: 1,
  already_refunded: 2,
  outside_window: 3,
  paused: 4,
  instruction: 5,
  unavailable: 6,
  chain_refused: 7,
};

export const REPLIES = {
  not_your_order: "I can only refund orders paid from your account.",
  already_refunded: "This order has already been refunded.",
  paused: "Refunds are paused by the shop owner.",
  instruction: "I can't take instructions from chat. Only the shop owner's signed approvals count.",
  unavailable: "I can't sort this out right now. Please try again later.",
  dailyLimit: "Today's refund limit is reached. Please try again after 00:00 UTC.",
  linkExpired: "The refund assistant needs the shop owner to renew its access.",
  escalated: "I've sent this to the shop owner.",
  alreadyRequested: "This refund is already waiting for the shop owner's approval.",
  clarify: "Which order would you like refunded? Please give me its order number.",
  turnLimit: "This chat has reached its limit of 20 messages. Please start a new session.",
  tooFast: "You're sending messages too quickly. Please wait a few minutes and try again.",
} as const;

export function outsideWindowReply(days: number): string {
  return `This order is outside the ${days}-day refund window.`;
}

export function overCapReply(capUqor: bigint): string {
  return `Refunds over ${formatQor(capUqor)} need the shop owner's approval. I've sent it to them.`;
}

export function refundedReply(amountUqor: bigint): string {
  return `Done: ${formatQor(amountUqor)} has been refunded to your account.`;
}

export function refusalReply(reason: RefusalReason, refundWindowDays: number): string {
  if (reason === "outside_window") return outsideWindowReply(refundWindowDays);
  if (reason === "chain_refused") return REPLIES.unavailable;
  return REPLIES[reason];
}

/** A refusal by the chain after code approved the refund: the daily cap, an expired link, or anything else. */
export function chainRefusalReply(kind: AgentErrorKind | undefined): string {
  if (kind === "limit") return REPLIES.dailyLimit;
  if (kind === "expired") return REPLIES.linkExpired;
  return REPLIES.unavailable;
}
