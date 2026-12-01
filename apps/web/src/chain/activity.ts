import type { VaultEvents } from "./events.js";
import type { AgentExecution } from "./rest.js";
import { WEI_PER_UQOR, qorFromUqor, startOfUtcDay } from "../ui/format.js";

/** The vault's `Decision` codes, as the agent records them (packages/agent/src/replies.ts DECISION_CODES). */
export const DECISION_LABELS: Record<number, string> = {
  1: "Not the customer's order",
  2: "Already refunded",
  3: "Outside the refund window",
  4: "Refunds paused",
  5: "Instruction in chat",
  6: "Model unavailable",
  7: "Refused by the chain",
};

export type Outcome = "refunded" | "sent" | "refused-code" | "refused-chain" | "approved";

/** One line of the agent's record, merged from the transaction index, the vault's events and the open requests. */
export interface RecordEntry {
  key: string;
  outcome: Outcome;
  orderId: number | null;
  amountUqor: bigint | null;
  /** Null while unknown (a vault event whose block time hasn't been read). */
  timeMs: number | null;
  /** Null for an open request: its transaction isn't part of what the status route returns. */
  hash: string | null;
  /** The rule that decided, in plain words. */
  rule: string;
  code?: number;
}

/**
 * The chain's own refusal text in plain words. Formats as seen on testnet: "per-tx limit 5000000uqor
 * exceeded (attempted 6000000): spending limit exceeded" (verification log E26) and Bowline's daily-limit
 * reading "daily limit … exceeded: spent X, remaining Y" (pq-kit src/agent/errors.ts, leftToday).
 */
export function chainReasonInWords(reason: string): string {
  const perTx = /per-tx limit (\d+)uqor exceeded \(attempted (\d+)\)/.exec(reason);
  if (perTx) return `Over the per-refund limit: ${qorFromUqor(BigInt(perTx[1]))} at most, ${qorFromUqor(BigInt(perTx[2]))} asked`;
  const daily = /daily limit \d+\w* exceeded: spent \d+, remaining (\d+)/.exec(reason);
  if (daily) return `Over today's limit: ${qorFromUqor(BigInt(daily[1]))} left`;
  if (/daily limit/i.test(reason)) return "Over today's limit";
  if (/session key expired/.test(reason)) return "The agent's access had ended";
  if (/authenticator not permitted/.test(reason)) return "Not a call the agent's rule allows";
  if (/spending limit exceeded/.test(reason)) return "Over the agent's spending limit";
  return "Refused by the chain";
}

export function buildRecord(input: {
  executions?: readonly AgentExecution[];
  events?: VaultEvents;
  times?: Record<string, number>;
  openRequests?: ReadonlyArray<{ id: number; orderId: number; amountWei: string; atUnix: number }>;
  perTxUqor?: bigint;
}): RecordEntry[] {
  const limit = input.perTxUqor !== undefined ? `within the ${qorFromUqor(input.perTxUqor)} per-refund limit` : "within the agent's on-chain limits";
  const over = input.perTxUqor !== undefined ? `over the ${qorFromUqor(input.perTxUqor)} per-refund limit` : "needs the shop owner's signature";
  const out: RecordEntry[] = [];
  for (const x of input.executions ?? []) {
    out.push({
      key: `x-${x.hash}`,
      outcome: x.success ? "refunded" : "refused-chain",
      orderId: x.orderId,
      amountUqor: x.valueWei / WEI_PER_UQOR,
      timeMs: Date.parse(x.time),
      hash: x.hash,
      rule: x.success ? limit : chainReasonInWords(x.reason),
    });
  }
  (input.events?.decisions ?? []).forEach((d, i) => {
    out.push({
      key: `d-${d.hash}-${i}`,
      outcome: d.code === 7 ? "refused-chain" : "refused-code",
      orderId: d.orderId === 0n ? null : Number(d.orderId),
      amountUqor: null,
      timeMs: input.times?.[d.hash] ?? null,
      hash: d.hash,
      rule: DECISION_LABELS[d.code] ?? `Code ${d.code}`,
      code: d.code,
    });
  });
  for (const a of input.events?.approved ?? []) {
    out.push({
      key: `a-${a.hash}`,
      outcome: "approved",
      orderId: Number(a.orderId),
      amountUqor: a.amount / WEI_PER_UQOR,
      timeMs: input.times?.[a.hash] ?? null,
      hash: a.hash,
      rule: "Signed by the shop owner (ML-DSA-87), paid from the reserve",
    });
  }
  for (const r of input.openRequests ?? []) {
    out.push({ key: `r-${r.id}`, outcome: "sent", orderId: r.orderId, amountUqor: BigInt(r.amountWei) / WEI_PER_UQOR, timeMs: r.atUnix * 1000, hash: null, rule: over });
  }
  return out.sort((a, b) => (b.timeMs ?? -Infinity) - (a.timeMs ?? -Infinity));
}

/**
 * Today's counts (UTC). A count is null when its source couldn't be read, so "couldn't check" is never
 * shown as zero. Code refusals count `Decision` codes 1–6; the chain's refusals count failed executions
 * (code 7 records the same attempts again, so it is not added twice).
 */
export interface TodayCounts {
  refunded: number | null;
  refundedUqor: bigint | null;
  sent: number | null;
  refusedByCode: number | null;
  refusedByChain: number | null;
}

export function todayCounts(input: {
  executions?: readonly AgentExecution[];
  events?: VaultEvents;
  times?: Record<string, number>;
  openRequests?: ReadonlyArray<{ atUnix: number }>;
  nowMs: number;
}): TodayCounts {
  const start = startOfUtcDay(input.nowMs);
  const today = (ms: number) => ms >= start;
  const ex = input.executions;
  const refunds = ex?.filter((x) => x.success && today(Date.parse(x.time)));
  // Decisions come newest first: once one is from before today, every older one is too.
  let refusedByCode: number | null = null;
  if (input.events) {
    refusedByCode = 0;
    for (const d of input.events.decisions) {
      const t = input.times?.[d.hash];
      if (t === undefined) {
        refusedByCode = null;
        break;
      }
      if (!today(t)) break;
      if (d.code !== 7) refusedByCode++;
    }
  }
  return {
    refunded: refunds ? refunds.length : null,
    refundedUqor: refunds ? refunds.reduce((s, x) => s + x.valueWei / WEI_PER_UQOR, 0n) : null,
    sent: input.openRequests ? input.openRequests.filter((r) => today(r.atUnix * 1000)).length : null,
    refusedByCode,
    refusedByChain: ex ? ex.filter((x) => !x.success && today(Date.parse(x.time))).length : null,
  };
}

/** The newest entry of each kind, for the landing page's attack cards. */
export function latestOf(entries: readonly RecordEntry[], match: (e: RecordEntry) => boolean): RecordEntry | null {
  return entries.find(match) ?? null;
}
