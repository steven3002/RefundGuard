import { Link, useSearchParams } from "react-router-dom";

import type { Outcome, RecordEntry } from "../../chain/activity.js";
import { useRecord } from "../../chain/useRecord.js";
import { startOfUtcDay } from "../../ui/format.js";
import { CompactMeter, useNow } from "../../ui/GuardrailMeter.js";
import { RecordBody } from "../landing/Landing.js";

const FILTERS: Array<{ key: string; label: string; match: (o: Outcome) => boolean }> = [
  { key: "all", label: "All", match: () => true },
  { key: "refunded", label: "Refunded", match: (o) => o === "refunded" },
  { key: "sent", label: "Sent to owner", match: (o) => o === "sent" },
  { key: "refused", label: "Refused", match: (o) => o === "refused-code" || o === "refused-chain" },
  { key: "approved", label: "Approved by owner", match: (o) => o === "approved" },
];

const EMPTY: Record<string, string> = {
  all: "No activity yet. Refunds, refusals and requests will appear here as they happen on chain.",
  refunded: "No instant refunds yet.",
  sent: "No refunds are waiting for the owner.",
  refused: "No refused attempts yet.",
  approved: "No refunds approved by the owner yet.",
};

/** The agent's full record (its "flight data recorder"), filterable, each line with its receipt. */
export function ActivityPage() {
  const now = useNow(1000);
  const record = useRecord();
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find((f) => f.key === params.get("outcome")) ?? FILTERS[0];
  const todayOnly = params.get("when") === "today";
  const start = startOfUtcDay(now);
  const entries = record.entries.filter((e: RecordEntry) => filter.match(e.outcome) && (!todayOnly || (e.timeMs !== null && e.timeMs >= start)));
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };
  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-8">
      <p className="label text-muted">Shop owner</p>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <h1 className="display text-5xl sm:text-6xl">Record</h1>
        <CompactMeter />
      </div>
      <p className="mt-3 max-w-prose text-muted">Everything the agent did for this vault, read from QoreChain testnet. Open a line to see why it happened.</p>
      <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filter the record">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            to={`?${new URLSearchParams({ ...(f.key === "all" ? {} : { outcome: f.key }), ...(todayOnly ? { when: "today" } : {}) })}`}
            replace
            aria-current={f.key === filter.key ? "true" : undefined}
            className={`pill min-h-11 px-4 text-sm ${f.key === filter.key ? "bg-ink text-white" : "bg-panel text-ink hover:bg-checking-tint"}`}
          >
            {f.label}
          </Link>
        ))}
        <label className="ml-auto inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-ink" checked={todayOnly} onChange={(e) => set("when", e.target.checked ? "today" : null)} />
          Today only (UTC)
        </label>
      </div>
      <div className="mt-6">
        <RecordBody record={{ ...record, entries }} now={now} receipts empty={todayOnly ? EMPTY[filter.key].replace(/ yet\./, " today.") : EMPTY[filter.key]} />
      </div>
      <p className="mt-6 text-xs text-muted">
        {record.complete ? "Showing every agent transaction to this vault and every event the vault recorded." : "Showing the newest agent transactions only: there were more than can be read at once."} Times
        of vault events come from their blocks.
      </p>
    </div>
  );
}
