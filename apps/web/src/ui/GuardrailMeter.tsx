import { CircleSlash, Clock, KeyRound, Pause, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { todayCounts } from "../chain/activity.js";
import { useChainFacts } from "../chain/direct.js";
import { VAULT_ADDRESS } from "../chain/generated/contracts.js";
import { lastFailed, useAgentStatus, useEventTimes, useExecutions, useVaultEvents } from "../chain/live.js";
import { explorerTx } from "../chain/rest.js";
import { age, qorFromUqor, qorNumber, untilUtcMidnight, utcTime } from "./format.js";
import { type MeterNumbers, type MeterState, NEARLY_USED, meterState, segmentLayout } from "./meterModel.js";
import { isZeroAddress } from "./pageNotice.js";

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Everything the meter needs, read live from the chain. */
export function useMeter() {
  const status = useAgentStatus();
  const executions = useExecutions();
  const events = useVaultEvents();
  const times = useEventTimes(events.data?.decisions.map((d) => d.hash) ?? []);
  const fallback = useChainFacts(lastFailed(status));
  const now = useNow(1000);
  const counts = todayCounts({ events: events.data, times: times.data, nowMs: now });
  const state = meterState({
    deployed: !isZeroAddress(VAULT_ADDRESS),
    status: status.data,
    fallback: status.data ? undefined : fallback.data,
    statusPending: status.isPending || (lastFailed(status) && fallback.isPending),
    statusError: lastFailed(status),
    executions: lastFailed(executions) ? undefined : executions.data,
    refusedByCode: lastFailed(events) || lastFailed(times) ? null : counts.refusedByCode,
    nowMs: now,
  });
  const retry = () => {
    void status.refetch();
    void executions.refetch();
    void events.refetch();
    if (lastFailed(status)) void fallback.refetch();
  };
  return { state, updatedAt: (status.data ? status.dataUpdatedAt : fallback.dataUpdatedAt) || null, now, retry };
}

const FULL = "rounded-card bg-paper p-5 ring-1 ring-line sm:p-7";

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className="btn-secondary mt-3" onClick={onRetry}>
      <RotateCw aria-hidden="true" className="h-4 w-4" />
      Try again
    </button>
  );
}

function Plain({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="py-6">
      {title && <p className="text-lg font-semibold">{title}</p>}
      <div className="mt-1 flex flex-col items-start text-sm text-muted">{children}</div>
    </div>
  );
}

export function GuardrailMeterView({
  state,
  updatedAt,
  now,
  onRetry,
  ownerView = false,
}: {
  state: MeterState;
  updatedAt: number | null;
  now: number;
  onRetry?: () => void;
  ownerView?: boolean;
}) {
  return (
    <section aria-labelledby="meter-title" className={FULL}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="meter-title" className="label font-bold text-ink">
          Today's refund limit
        </h2>
        {state.kind === "ready" && updatedAt && (
          <span className="label flex items-center gap-1.5 text-muted">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ink" />
            Live from QoreChain · updated {age(now - updatedAt)}
          </span>
        )}
      </div>
      {state.kind === "not-deployed" && <Plain>The shop's contracts aren't deployed yet, so there's no limit to show.</Plain>}
      {state.kind === "loading" && (
        <div className="py-6">
          <div className="h-10 rounded-[10px] bg-panel ring-1 ring-control" aria-hidden="true" />
          <p className="mt-3 text-sm text-muted" role="status">
            Reading the agent's limits from QoreChain…
          </p>
        </div>
      )}
      {state.kind === "error" && (
        <Plain>
          The agent's limits can't be read right now.
          {onRetry && <RetryButton onRetry={onRetry} />}
        </Plain>
      )}
      {state.kind === "no-rule" && <Plain>The agent has no spending rule on chain, so the chain refuses every instant refund.</Plain>}
      {state.kind === "ready" && <Ready m={state.m} now={now} onRetry={onRetry} ownerView={ownerView} />}
    </section>
  );
}

function Ready({ m, now, onRetry, ownerView }: { m: MeterNumbers; now: number; onRetry?: () => void; ownerView: boolean }) {
  const daily = Number(m.dailyUqor);
  const perTxShare = daily > 0 ? Math.min(1, Number(m.perTxUqor) / daily) : 0;
  const reset = `00:00 UTC (in ${untilUtcMidnight(now)})`;
  const used = m.usedUqor;
  const left = used === null ? null : used >= m.dailyUqor ? 0n : m.dailyUqor - used;
  const valueText =
    used === null
      ? `Today's total can't be read right now. Limit ${qorFromUqor(m.dailyUqor)} a day, ${qorFromUqor(m.perTxUqor)} per refund.`
      : `${m.atLeast ? "At least " : ""}${qorNumber(used)} of ${qorFromUqor(m.dailyUqor)} used today, ${qorFromUqor(left!)} left, resets at 00:00 UTC.${
          m.refusedToday === null ? "" : ` ${m.refusedToday} attempts refused today.`
        }`;
  const announce = useAnnouncement(used, m.dailyUqor);
  // Only a refund that arrives after the first read grows into place; the first read draws still.
  const seen = useRef<Set<string> | null>(null);
  if (seen.current === null && used !== null) seen.current = new Set(m.segments.map((s) => s.hash));
  const fresh = (hash: string) => seen.current !== null && !seen.current.has(hash);
  const dim = m.paused || m.accessEnded;

  return (
    <div className="mt-4">
      {used === null ? (
        <p className="text-lg font-semibold">Today's total can't be read right now.</p>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="display text-5xl sm:text-6xl">
            {m.atLeast && <span className="text-3xl">at least </span>}
            {qorNumber(used)}
            <span className="text-muted"> / {qorNumber(m.dailyUqor)} QOR</span>
          </span>
          <span className="text-sm text-muted">used today · {qorFromUqor(left!)} left</span>
        </p>
      )}

      {m.paused && (
        <p className="mt-3 flex items-start gap-2 text-sm font-semibold">
          <Pause aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-checking" />
          {ownerView ? "Paused: the agent can't refund until you resume." : "Paused by the shop owner: the agent can't refund until they resume."}
        </p>
      )}
      {m.source === "chain" && (
        <p className="mt-3 text-xs text-muted">
          The agent's service isn't answering, so these limits were read from the chain directly. Its access couldn't be checked.
        </p>
      )}
      {m.accessEnded && (
        <p className="mt-3 flex items-start gap-2 text-sm font-semibold">
          <KeyRound aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          The agent's access has ended. It can't refund until the owner re-links it with the setup tool.
        </p>
      )}

      {/* The bar: one segment per refund on a scale from 0 to the daily limit, the limit line at its end. */}
      <div className="relative mt-5">
        <div
          role="meter"
          aria-label="Instant refunds today against the daily limit"
          aria-valuemin={0}
          aria-valuemax={daily / 1e6}
          aria-valuenow={used === null ? undefined : Number(used) / 1e6}
          aria-valuetext={valueText}
          tabIndex={0}
          className={`relative flex h-10 overflow-hidden rounded-l-[10px] bg-panel ring-1 ring-inset ring-control ${dim ? "opacity-40" : ""}`}
        >
          {used !== null &&
            segmentLayout(m.segments, m.dailyUqor).map((g) => (
              <Seg key={g.segments[0].hash} share={g.share} title={segTitle(g.segments)} fresh={g.segments.some((x) => fresh(x.hash))} />
            ))}
          {used === null && (
            <span className="m-auto px-3 text-center text-xs text-muted">Couldn't read today's refunds</span>
          )}
        </div>
        <div aria-hidden="true" className="absolute -right-0.5 -top-1.5 h-[calc(100%+12px)] w-1 rounded bg-ink" />
      </div>

      {/* Scale */}
      <div aria-hidden="true" className="relative mt-1.5 h-4 font-mono text-[11px] text-muted">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: `${f * 100}%` }}>
            {qorNumber(BigInt(Math.round(daily * f)))}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="relative mt-1 h-3">
        <div className="absolute top-0 h-2 border-x border-b border-control" style={{ left: `${NEARLY_USED * 100}%`, right: 0 }} />
        <span className="label absolute top-2.5 text-[10px] text-muted" style={{ left: `${NEARLY_USED * 100}%` }}>
          nearly used
        </span>
      </div>

      {/* Ruler: the per-refund limit on the same scale. */}
      <div className="mt-6">
        <div aria-hidden="true" className="h-2.5 border-x-2 border-b-2 border-ink" style={{ width: `${perTxShare * 100}%`, minWidth: "16px" }} />
        <p className="mt-1.5 text-sm">
          <span className="font-semibold">One refund can be at most {qorFromUqor(m.perTxUqor)}.</span> Bigger ones go to the shop owner.
        </p>
      </div>

      {used !== null && m.band === "reached" && (
        <p className="mt-3 text-sm font-semibold">
          Today's limit is reached. Refunds resume at {reset}. Bigger or urgent refunds can still go to the owner.
        </p>
      )}
      {used !== null && m.band === "nearly" && <p className="mt-3 text-sm font-semibold">Nearly used: {qorFromUqor(left!)} left today.</p>}
      {used === null && (
        <p className="mt-3 text-sm text-muted">
          Today's total can't be read right now (the chain's transaction index didn't answer).
          {onRetry && <RetryButton onRetry={onRetry} />}
        </p>
      )}

      <Refused count={m.refusedToday} />
      <p className="mt-2 text-sm text-muted">Resets at {reset}.</p>

      <div className="mt-4 border-t border-line pt-4">
        <p className="flex items-start gap-2 text-sm">
          <Clock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-attention" />
          <span>
            {m.waiting.count === 0 ? (
              "Nothing is waiting for the shop owner."
            ) : (
              <>
                <span className="font-semibold">
                  Waiting for the owner: {m.waiting.count} {m.waiting.count === 1 ? "refund" : "refunds"}, {qorFromUqor(m.waiting.uqor)}.
                </span>{" "}
                Paid from the {qorFromUqor(m.reserveUqor)} reserve if signed; it doesn't use today's limit.{" "}
                <Link className="link" to="/owner/approvals">
                  {ownerView ? "Review" : "See the requests"}
                </Link>
              </>
            )}
          </span>
        </p>
      </div>

      <details className="mt-4 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold">How this is counted</summary>
        <p className="max-w-prose pb-2 text-muted">
          The limits are read from the agent's on-chain rule. Today's total adds up the agent's successful refunds since 00:00 UTC from the chain's transaction index. The chain
          keeps its own count and refuses anything over the limit, whatever this page shows.
        </p>
      </details>
      {used !== null && m.segments.length > 0 && <TodayTable m={m} />}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}

function Seg({ share, title, fresh }: { share: number; title: string; fresh: boolean }) {
  return <span title={title} className={`h-full border-r-2 border-paper bg-held last:border-r-0 ${fresh ? "meter-grow" : ""}`} style={{ width: `${share * 100}%` }} />;
}

function segTitle(segs: Array<{ orderId: number | null; uqor: bigint; timeMs: number }>): string {
  if (segs.length > 1) return `${segs.length} small refunds, ${qorFromUqor(segs.reduce((s, x) => s + x.uqor, 0n))}`;
  const s = segs[0];
  return `Order ${s.orderId === null ? "unknown" : `#${s.orderId}`} · ${qorFromUqor(s.uqor)} · ${utcTime(s.timeMs)}`;
}

function Refused({ count }: { count: number | null }) {
  if (count === null) return <p className="mt-4 text-sm text-muted">Refused attempts today couldn't be counted right now.</p>;
  if (count === 0) return <p className="mt-4 text-sm">No refused attempts today.</p>;
  const shown = Math.min(count, 10);
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span aria-hidden="true" className="flex gap-0.5">
        {Array.from({ length: shown }, (_, i) => (
          <CircleSlash key={i} className="h-4 w-4 text-danger" strokeWidth={2.25} />
        ))}
      </span>
      {count > 10 && <span className="font-mono text-xs text-danger">+{count - 10}</span>}
      <Link className="link" to="/owner/activity?outcome=refused">
        {count} {count === 1 ? "attempt" : "attempts"} refused today
      </Link>
      <span className="text-muted">none of them moved money</span>
    </p>
  );
}

function TodayTable({ m }: { m: MeterNumbers }) {
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold">Today's refunds ({m.segments.length})</summary>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="label text-muted">
            <tr>
              <th className="py-2 pr-3 font-normal">Time</th>
              <th className="py-2 pr-3 font-normal">Order</th>
              <th className="py-2 pr-3 font-normal">Amount</th>
              <th className="py-2 font-normal">Transaction</th>
            </tr>
          </thead>
          <tbody className="figure">
            {m.segments.map((s) => (
              <tr key={s.hash} className="border-t border-line">
                <td className="py-2 pr-3">{utcTime(s.timeMs)}</td>
                <td className="py-2 pr-3">{s.orderId === null ? "–" : `#${s.orderId}`}</td>
                <td className="py-2 pr-3">{qorFromUqor(s.uqor)}</td>
                <td className="py-2">
                  <a className="link" href={explorerTx(s.hash)} target="_blank" rel="noreferrer" aria-label={`Transaction ${s.hash}`}>
                    View
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** One short polite sentence when today's total changes after the first read. */
function useAnnouncement(used: bigint | null, daily: bigint): string {
  const prev = useRef<bigint | null | undefined>(undefined);
  const [text, setText] = useState("");
  useEffect(() => {
    if (prev.current !== undefined && prev.current !== null && used !== null && used > prev.current) {
      setText(`New refund: ${qorFromUqor(used - prev.current)}. ${qorNumber(used)} of ${qorFromUqor(daily)} used today.`);
    }
    prev.current = used;
  }, [used, daily]);
  return text;
}

/** Compact form for the chat and record headers: one line and a thin bar. */
export function CompactMeterView({ state }: { state: MeterState }) {
  if (state.kind === "not-deployed") return <p className="text-sm text-muted">The shop's contracts aren't deployed yet.</p>;
  if (state.kind === "loading") return <p className="text-sm text-muted">Reading the agent's limits from QoreChain…</p>;
  if (state.kind === "error") return <p className="text-sm text-muted">The agent's limits can't be read right now.</p>;
  if (state.kind === "no-rule") return <p className="text-sm text-muted">The agent has no spending rule on chain.</p>;
  const m = state.m;
  const used = m.usedUqor;
  const left = used === null ? null : used >= m.dailyUqor ? 0n : m.dailyUqor - used;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span>
        <span className="font-semibold">Instant refunds up to {qorFromUqor(m.perTxUqor)}</span>
        {" · "}
        {m.paused ? "paused by the shop owner" : left === null ? "today's total can't be read right now" : `${m.atLeast ? "at most " : ""}${qorFromUqor(left)} left today`}
      </span>
      {used !== null && (
        <span
          role="meter"
          aria-label="Today's instant refunds"
          aria-valuemin={0}
          aria-valuemax={Number(m.dailyUqor) / 1e6}
          aria-valuenow={Number(used) / 1e6}
          aria-valuetext={`${qorNumber(used)} of ${qorFromUqor(m.dailyUqor)} used today`}
          className={`flex h-1.5 w-28 overflow-hidden rounded-pill bg-panel ring-1 ring-control ${m.paused ? "opacity-40" : ""}`}
        >
          <span className="h-full bg-held" style={{ width: `${Math.min(1, Number(used) / Number(m.dailyUqor || 1n)) * 100}%` }} />
        </span>
      )}
    </div>
  );
}

export function GuardrailMeter({ ownerView = false }: { ownerView?: boolean }) {
  const { state, updatedAt, now, retry } = useMeter();
  return <GuardrailMeterView state={state} updatedAt={updatedAt} now={now} onRetry={retry} ownerView={ownerView} />;
}

export function CompactMeter() {
  const { state } = useMeter();
  return <CompactMeterView state={state} />;
}
