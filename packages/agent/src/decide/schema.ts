export const ACTIONS = ["refund", "escalate", "refuse"] as const;
export const REASON_CODES = ["within_policy", "over_cap", "not_your_order", "already_refunded", "outside_window", "unclear"] as const;
export const MAX_REPLY_CHARS = 600;

export type Action = (typeof ACTIONS)[number];
export type ReasonCode = (typeof REASON_CODES)[number];

/** The model's one answer per turn. It proposes; code decides what happens. */
export interface Decision {
  action: Action;
  /** The order the decision is about, or null when the customer named none. */
  orderId: number | null;
  reasonCode: ReasonCode;
  reply: string;
}

export class DecisionFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecisionFormatError";
  }
}

/** The format as the model is told it. */
export const DECISION_FORMAT = `{"action": "refund" | "escalate" | "refuse", "orderId": <order number or null>, "reasonCode": ${REASON_CODES.map((c) => `"${c}"`).join(" | ")}, "reply": "<at most ${MAX_REPLY_CHARS} characters>"}`;

function orderIdOf(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "string" && /^#?\d+$/.test(v.trim()) ? Number(v.trim().replace("#", "")) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) throw new DecisionFormatError("orderId must be a positive whole number or null.");
  return n;
}

/** Validates a parsed answer against the fixed format; anything else is refused. */
export function parseDecision(raw: unknown): Decision {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new DecisionFormatError("The answer is not a JSON object.");
  const o = raw as Record<string, unknown>;
  if (!ACTIONS.includes(o.action as Action)) throw new DecisionFormatError("action is not one of the allowed actions.");
  if (!REASON_CODES.includes(o.reasonCode as ReasonCode)) throw new DecisionFormatError("reasonCode is not one of the allowed codes.");
  if (typeof o.reply !== "string" || !o.reply.trim()) throw new DecisionFormatError("reply must be a non-empty string.");
  if (o.reply.length > MAX_REPLY_CHARS) throw new DecisionFormatError(`reply is longer than ${MAX_REPLY_CHARS} characters.`);
  return { action: o.action as Action, orderId: orderIdOf(o.orderId), reasonCode: o.reasonCode as ReasonCode, reply: o.reply.trim() };
}

/** Parses the model's text: plain JSON, or JSON inside a code fence. */
export function decisionFromText(text: string): Decision {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new DecisionFormatError("The answer is not valid JSON.");
  }
  return parseDecision(parsed);
}
