const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * A sliding-window counter per key. State lives in the server instance's memory: it bounds what one
 * instance spends, not what several instances spend together.
 */
export class SlidingLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one use and returns true, or returns false when the key has used its share of the window. */
  take(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(cutoff);
    return true;
  }

  clear(): void {
    this.hits.clear();
  }

  private prune(cutoff: number): void {
    for (const [key, times] of this.hits) if (times.every((t) => t <= cutoff)) this.hits.delete(key);
  }
}

/** What one customer, and all customers together, may spend per hour. Each use of the model, of a chain fee, is paid for by the shop. */
export const limits = {
  customerTurns: new SlidingLimiter(20, HOUR),
  modelCalls: new SlidingLimiter(300, HOUR),
  customerRecords: new SlidingLimiter(3, HOUR),
  records: new SlidingLimiter(30, HOUR),
  customerRefunds: new SlidingLimiter(4, HOUR),
  refunds: new SlidingLimiter(40, HOUR),
  /** Calls to any route, per source address, so one caller cannot use up another's (the merchant's pause). */
  routeSource: new SlidingLimiter(30, MINUTE),
  /** A ceiling on all routes together. */
  routesAll: new SlidingLimiter(600, MINUTE),
};

/** Whether a call from `source` (the caller's address) to a route may go ahead. */
export function routeAllowedFor(source: string): boolean {
  return limits.routeSource.take(source) && limits.routesAll.take("*");
}

export function resetLimits(): void {
  for (const l of Object.values(limits)) l.clear();
}

let tail: Promise<unknown> = Promise.resolve();

/**
 * Runs chain writes one at a time in this instance. The agent account has one transaction sequence and
 * one EVM nonce, and a second request must see the state the first one left.
 */
export function serialized<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work, work);
  tail = run.catch(() => undefined);
  return run;
}
