/**
 * What `/api/chat` answers. `ok: true` adds the agent package's `TurnResult`
 * (packages/agent/src/index.ts): `reply`, `action`, `orderId`, `txHash`, `decisionTx`. `ok: false` carries
 * only `reply` (session problems, rate limits, an unreachable service).
 */
export interface ChatAnswer {
  ok: boolean;
  reply?: string;
  action?: "refund" | "escalate" | "clarify" | "refused";
  orderId?: number | null;
  txHash?: string;
  decisionTx?: string;
}

/**
 * The agent's fixed replies, word for word (packages/agent/src/replies.ts REPLIES). A test checks this
 * copy against the package, so the two can't drift apart.
 */
export const AGENT_REPLIES = {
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

export type ReplyKind = keyof typeof AGENT_REPLIES | "outside_window" | "over_cap" | "refunded" | "length" | "session" | "rate" | "session_unavailable";

/** The agent's templated replies and the routes' own fixed texts (apps/web/api/chat.ts, packages/agent/src/session.ts). */
const PATTERNS: Array<[ReplyKind, RegExp]> = [
  ["outside_window", /^This order is outside the \d+-day refund window\.$/],
  ["over_cap", /^Refunds over \d+(\.\d+)? QOR need the shop owner's approval\. I've sent it to them\.$/],
  ["refunded", /^Done: \d+(\.\d+)? QOR has been refunded to your account\.$/],
  ["length", /^Please write a message of 1 to \d+ characters\.$/],
  ["session", /^Please sign in again: [^<>]{1,200}$/],
  ["rate", /^Too many requests\. Please try again in a minute\.$/],
  ["session_unavailable", /^I can't check your sign-in right now\. Please try again in a moment\.$/],
];

/**
 * Which fixed text a reply is. The interface shows a customer only these texts: anything else is replaced
 * by the "can't sort this out" reply, so no other words (a model's included) can reach the screen.
 */
export function replyKind(reply: string | undefined): ReplyKind | null {
  if (!reply) return null;
  for (const [k, v] of Object.entries(AGENT_REPLIES)) if (v === reply) return k as ReplyKind;
  for (const [k, re] of PATTERNS) if (re.test(reply)) return k;
  return null;
}

export function safeReply(reply: string | undefined): { text: string; kind: ReplyKind } {
  const kind = replyKind(reply);
  return kind ? { text: reply!, kind } : { text: AGENT_REPLIES.unavailable, kind: "unavailable" };
}

/** Posts one chat turn. A request that never reaches the server throws (a network failure), so the page can say "didn't reach the assistant". */
export async function postChat(payload: { session: { text: string; signature: unknown }; message: string }, f: typeof fetch = fetch): Promise<{ status: number; answer: ChatAnswer }> {
  const res = await f("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = (await res.json().catch(() => null)) as ChatAnswer | null;
  return { status: res.status, answer: body ?? { ok: false } };
}
