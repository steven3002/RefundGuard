import type { ChainFacts } from "../chain/direct.js";
import type { AgentExecution, AgentStatus } from "../chain/rest.js";
import { WEI_PER_UQOR, startOfUtcDay } from "./format.js";

/**
 * The guardrail meter's state, from the chain only. "Couldn't check" is its own state and is never shown
 * as zero refunded or zero refused.
 */
export type MeterState =
  | { kind: "not-deployed" }
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "no-rule" }
  | { kind: "ready"; m: MeterNumbers };

export interface Segment {
  hash: string;
  orderId: number | null;
  uqor: bigint;
  timeMs: number;
}

export interface MeterNumbers {
  perTxUqor: bigint;
  dailyUqor: bigint;
  /** Null when today's refunds couldn't be read (the "partial" state: scale and ruler, no bar). */
  usedUqor: bigint | null;
  segments: Segment[];
  /** More executions than could be read: the total is a lower bound. */
  atLeast: boolean;
  /** Null when either source of refusals couldn't be read. */
  refusedToday: number | null;
  paused: boolean;
  /** The agent's access (its link) has ended: none, revoked, or past its expiry. Null when it couldn't be checked. */
  accessEnded: boolean | null;
  /** "api": the agent's status route answered; "chain": it didn't, and the facts were read from the chain directly. */
  source: "api" | "chain";
  linkExpiryMs: number | null;
  waiting: { count: number; uqor: bigint };
  reserveUqor: bigint;
  band: "empty" | "normal" | "nearly" | "reached";
}

export const NEARLY_USED = 0.75;

export function meterState(input: {
  deployed: boolean;
  status?: AgentStatus;
  /** Read from the chain directly when the status route can't be reached. */
  fallback?: ChainFacts;
  statusPending: boolean;
  statusError: boolean;
  executions?: { items: readonly AgentExecution[]; complete: boolean };
  refusedByCode: number | null;
  nowMs: number;
}): MeterState {
  if (!input.deployed) return { kind: "not-deployed" };
  const s: (ChainFacts & { link?: AgentStatus["link"] }) | undefined = input.status ?? input.fallback;
  if (!s) return { kind: input.statusPending ? "loading" : "error" };
  if (!s.rule) return { kind: "no-rule" };
  const perTxUqor = BigInt(s.rule.perTxUqor);
  const dailyUqor = BigInt(s.rule.dailyUqor);
  const start = startOfUtcDay(input.nowMs);
  const today = input.executions?.items.filter((x) => Date.parse(x.time) >= start);
  const segments: Segment[] = (today ?? [])
    .filter((x) => x.success)
    .map((x) => ({ hash: x.hash, orderId: x.orderId, uqor: x.valueWei / WEI_PER_UQOR, timeMs: Date.parse(x.time) }))
    .sort((a, b) => a.timeMs - b.timeMs);
  const usedUqor = today ? segments.reduce((sum, x) => sum + x.uqor, 0n) : null;
  const refusedByChain = today ? today.filter((x) => !x.success).length : null;
  const refusedToday = refusedByChain === null || input.refusedByCode === null ? null : refusedByChain + input.refusedByCode;
  const linkKnown = !!input.status;
  const expiryMs = s.link ? Number(s.link.expiryUnix) * 1000 : null;
  const accessEnded = !linkKnown ? null : !s.link || s.link.state !== "active" || (expiryMs !== null && expiryMs <= input.nowMs);
  const band =
    usedUqor === null || usedUqor === 0n ? "empty" : usedUqor >= dailyUqor ? "reached" : Number(usedUqor) >= NEARLY_USED * Number(dailyUqor) ? "nearly" : "normal";
  return {
    kind: "ready",
    m: {
      perTxUqor,
      dailyUqor,
      usedUqor,
      segments,
      atLeast: !!input.executions && !input.executions.complete,
      refusedToday,
      paused: s.paused,
      accessEnded,
      source: input.status ? "api" : "chain",
      linkExpiryMs: expiryMs,
      waiting: { count: s.openRequests.length, uqor: s.openRequests.reduce((sum, r) => sum + BigInt(r.amountWei) / WEI_PER_UQOR, 0n) },
      reserveUqor: BigInt(s.reserveWei) / WEI_PER_UQOR,
      band,
    },
  };
}

/** Segment widths as a share of the daily limit; slivers too thin to see are merged into one. */
export function segmentLayout(segments: readonly Segment[], dailyUqor: bigint, minShare = 0.012): Array<{ share: number; segments: Segment[] }> {
  const out: Array<{ share: number; segments: Segment[] }> = [];
  const total = Number(dailyUqor);
  for (const s of segments) {
    const share = total > 0 ? Number(s.uqor) / total : 0;
    const last = out[out.length - 1];
    if (last && share < minShare && last.segments.every((x) => Number(x.uqor) / total < minShare)) {
      last.share += share;
      last.segments.push(s);
    } else out.push({ share, segments: [s] });
  }
  // The bar never draws past the limit, even if the read total is over it.
  let used = 0;
  return out.map((g) => {
    const share = Math.max(0, Math.min(g.share, 1 - used));
    used += share;
    return { ...g, share };
  });
}
