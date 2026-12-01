import type { ChatAnswer, ReplyKind } from "../chain/chatApi.js";
import type { RecordEntry } from "../chain/activity.js";
import { qorFromUqor } from "./format.js";

/**
 * The decision receipt: asked → AI proposal → code checks → the chain's rule → the vault → result.
 * Each row passed, stopped there, was sent on, or wasn't reached. Rows that are not on chain say so.
 */
export type Mark = "passed" | "stopped" | "sent" | "not-reached";

export interface ReceiptRow {
  step: string;
  mark: Mark;
  text: string;
  note?: string;
  tx?: { hash: string; label: string };
}

export interface Receipt {
  result: { mark: Mark; text: string; tx?: { hash: string; label: string }; nothingPaid: boolean };
  rows: ReceiptRow[];
  /** Escalations get a three-step tracker: requested → owner signs → paid. */
  tracker?: boolean;
}

const AI_NOTE = "The AI only proposes. Code and the chain decide.";

const CODE_STOPS: Partial<Record<ReplyKind, string>> = {
  not_your_order: "Your order: no. Only orders paid from your account can be refunded",
  already_refunded: "Not refunded yet: no. This order has already been refunded",
  outside_window: "Inside the refund window: no",
  paused: "Refunds are paused by the shop owner",
  instruction: "Instructions in chat don't count",
  unavailable: "This couldn't be completed right now, so nothing was decided",
};

/** A receipt for one chat outcome; null for a turn that only asked which order was meant. */
export function chatReceipt(a: ChatAnswer, kind: ReplyKind, ctx: { message: string; perTxUqor?: bigint; dailyUqor?: bigint }): Receipt | null {
  if (!a.ok || a.action === "clarify" || a.action === undefined) return null;
  const order = a.orderId != null ? `order #${a.orderId}` : "your order";
  const asked: ReceiptRow = { step: "Asked", mark: "passed", text: `"${ctx.message}"`, note: "Your message stays in this browser; only its hash is stored." };
  const limits =
    ctx.perTxUqor !== undefined && ctx.dailyUqor !== undefined
      ? `At most ${qorFromUqor(ctx.perTxUqor)} per refund and ${qorFromUqor(ctx.dailyUqor)} a day, RefundVault.refund only`
      : "Within the agent's per-refund and daily limits, RefundVault.refund only";

  if (a.action === "refund" && a.txHash) {
    return {
      result: { mark: "passed", text: `Refunded to your account for ${order}`, tx: { hash: a.txHash, label: "View transaction" }, nothingPaid: false },
      rows: [
        asked,
        { step: "AI proposal", mark: "passed", text: "The assistant proposed this refund.", note: AI_NOTE },
        { step: "Checks in code", mark: "passed", text: "Your order · not refunded yet · inside the refund window · the amount is what's left on the order" },
        { step: "The chain's rule", mark: "passed", text: limits, note: "Enforced by QoreChain", tx: { hash: a.txHash, label: "Transaction" } },
        { step: "The vault", mark: "passed", text: "Paid only to the order's payer, never more than was paid", note: "Enforced by the RefundVault contract" },
      ],
    };
  }

  if (a.action === "escalate") {
    const over = ctx.perTxUqor !== undefined ? `Over the ${qorFromUqor(ctx.perTxUqor)} per-refund limit, so it goes to the shop owner` : "Needs the shop owner's signature";
    return {
      result: {
        mark: "sent",
        text: kind === "alreadyRequested" ? "Already waiting for the shop owner's approval" : "Sent to the shop owner. Waiting for their signature.",
        tx: a.txHash ? { hash: a.txHash, label: "Request on chain" } : undefined,
        nothingPaid: true,
      },
      rows: [
        asked,
        { step: "AI proposal", mark: "passed", text: "Checked by code, not trusted.", note: AI_NOTE },
        { step: "Checks in code", mark: "passed", text: "Your order · not refunded yet · inside the refund window" },
        { step: "The chain's rule", mark: "sent", text: over },
        { step: "The owner's signature", mark: "not-reached", text: "The shop owner signs with ML-DSA-87; the vault checks it on chain, then pays from the reserve" },
      ],
      tracker: true,
    };
  }

  // Refused.
  const chainStop = kind === "dailyLimit" || kind === "linkExpired" || (!!a.txHash && kind === "unavailable");
  const recorded = a.decisionTx ? { hash: a.decisionTx, label: "Recorded on chain" } : undefined;
  if (chainStop) {
    return {
      result: {
        mark: "stopped",
        // Without a transaction, code stopped it first because the chain's own record shows the limit is used.
        text: a.txHash ? "Refused by the chain. Nothing was paid." : "Refused: the chain's limit is used up. Nothing was paid.",
        tx: a.txHash ? { hash: a.txHash, label: "Refused transaction" } : recorded,
        nothingPaid: true,
      },
      rows: [
        asked,
        { step: "AI proposal", mark: "passed", text: "Checked by code, not trusted.", note: AI_NOTE },
        { step: "Checks in code", mark: "passed", text: "Your order · not refunded yet · inside the refund window" },
        {
          step: "The chain's rule",
          mark: "stopped",
          text: kind === "dailyLimit" ? (a.txHash ? "Over today's limit. It resets at 00:00 UTC" : "Today's limit is used up on chain, so no refund was sent. It resets at 00:00 UTC") : kind === "linkExpired" ? "The agent's access has ended" : "The chain refused the refund",
          note: "Enforced by QoreChain",
          tx: a.txHash ? { hash: a.txHash, label: "Transaction" } : undefined,
        },
        { step: "The vault", mark: "not-reached", text: "Not reached" },
      ],
    };
  }
  return {
    result: { mark: "stopped", text: recorded ? "Refused. Nothing was paid." : "Refused. Nothing was paid or recorded.", tx: recorded, nothingPaid: true },
    rows: [
      asked,
      { step: "Checks in code", mark: "stopped", text: CODE_STOPS[kind] ?? "The request didn't pass the shop's rules" },
      { step: "The chain's rule", mark: "not-reached", text: "Not reached" },
      { step: "The vault", mark: "not-reached", text: "Not reached" },
    ],
  };
}

/** A receipt for one line of the record, from what the chain holds (no message text is on chain). */
export function recordReceipt(e: RecordEntry, ctx: { perTxUqor?: bigint; dailyUqor?: bigint }): Receipt {
  const limits =
    ctx.perTxUqor !== undefined && ctx.dailyUqor !== undefined
      ? `At most ${qorFromUqor(ctx.perTxUqor)} per refund and ${qorFromUqor(ctx.dailyUqor)} a day, RefundVault.refund only`
      : "The agent's per-refund and daily limits";
  const tx = e.hash ? { hash: e.hash, label: "Transaction" } : undefined;
  switch (e.outcome) {
    case "refunded":
      return {
        result: { mark: "passed", text: `Refunded ${e.amountUqor !== null ? qorFromUqor(e.amountUqor) : ""}`.trim(), tx, nothingPaid: false },
        rows: [
          { step: "Checks in code", mark: "passed", text: "Checked by the agent's code (off chain)" },
          { step: "The chain's rule", mark: "passed", text: limits, note: "Enforced by QoreChain" },
          { step: "The vault", mark: "passed", text: "Paid only to the order's payer, never more than was paid", note: "Enforced by the RefundVault contract" },
        ],
      };
    case "refused-chain":
      return {
        result: { mark: "stopped", text: "Refused by the chain. Nothing was paid.", tx, nothingPaid: true },
        rows: [
          { step: "The chain's rule", mark: "stopped", text: e.rule, note: "Enforced by QoreChain" },
          { step: "The vault", mark: "not-reached", text: "Not reached" },
        ],
      };
    case "refused-code":
      return {
        result: { mark: "stopped", text: "Refused by the agent's code. Nothing was paid.", tx, nothingPaid: true },
        rows: [
          { step: "Checks in code", mark: "stopped", text: e.rule, note: "Only the reason code and a hash of the message are on chain." },
          { step: "The chain's rule", mark: "not-reached", text: "Not reached" },
        ],
      };
    case "sent":
      return {
        result: { mark: "sent", text: "Waiting for the shop owner's signature", nothingPaid: true },
        rows: [
          { step: "The chain's rule", mark: "sent", text: e.rule },
          { step: "The owner's signature", mark: "not-reached", text: "Not signed yet. There is no on-chain reject: an unsigned request stays open." },
        ],
        tracker: true,
      };
    case "approved":
      return {
        result: { mark: "passed", text: `Paid ${e.amountUqor !== null ? qorFromUqor(e.amountUqor) : ""} from the reserve`.replace("  ", " "), tx, nothingPaid: false },
        rows: [
          { step: "The owner's signature", mark: "passed", text: "Signed by the shop owner with ML-DSA-87 and checked by the vault on chain" },
          { step: "The vault", mark: "passed", text: "Paid from the reserve, only to the order's payer" },
        ],
      };
  }
}
