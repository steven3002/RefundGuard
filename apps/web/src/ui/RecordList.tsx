import { ArrowRightCircle, CircleCheck, CircleSlash, ShieldCheck } from "lucide-react";

import type { Outcome, RecordEntry } from "../chain/activity.js";
import { DecisionReceipt, TxLink } from "./DecisionReceipt.js";
import { qorFromUqor, utcDateTime, utcTime, startOfUtcDay } from "./format.js";
import { recordReceipt } from "./receiptModel.js";
import { StatusChip, type Status } from "./StatusChip.js";

export const OUTCOME: Record<Outcome, { status: Status; word: string; icon: typeof CircleCheck }> = {
  refunded: { status: "held", word: "Refunded", icon: CircleCheck },
  approved: { status: "held", word: "Approved by owner", icon: ShieldCheck },
  sent: { status: "attention", word: "Sent to owner", icon: ArrowRightCircle },
  "refused-code": { status: "refused", word: "Refused by code", icon: CircleSlash },
  "refused-chain": { status: "refused", word: "Refused by the chain", icon: CircleSlash },
};

export function OutcomeChip({ outcome }: { outcome: Outcome }) {
  const o = OUTCOME[outcome];
  return (
    <StatusChip status={o.status} icon={o.icon}>
      {o.word}
    </StatusChip>
  );
}

function when(ms: number | null, now: number): string {
  if (ms === null) return "time not read";
  return ms >= startOfUtcDay(now) ? utcTime(ms) : utcDateTime(ms);
}

/**
 * The record as rows: a table-like grid on wide screens, two-line cards on phones. With `receipts`, each
 * row opens its decision receipt.
 */
export function RecordList({
  entries,
  now,
  receipts = false,
  ctx = {},
}: {
  entries: readonly RecordEntry[];
  now: number;
  receipts?: boolean;
  ctx?: { perTxUqor?: bigint; dailyUqor?: bigint };
}) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {entries.map((e) => (
        <li key={e.key} className="py-3">
          <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[7.5rem_12.5rem_4.5rem_5.5rem_1fr_auto]">
            <span className="figure order-2 text-sm text-muted sm:order-none">{when(e.timeMs, now)}</span>
            <span className="order-1 sm:order-none">
              <OutcomeChip outcome={e.outcome} />
            </span>
            <span className="figure order-3 text-sm sm:order-none">{e.orderId === null ? "No order" : `Order #${e.orderId}`}</span>
            <span className="figure order-4 text-right text-sm sm:order-none sm:text-left">{e.amountUqor === null ? "–" : qorFromUqor(e.amountUqor)}</span>
            <span className="order-5 col-span-2 text-sm sm:order-none sm:col-span-1">{e.rule}</span>
            <span className="order-6 col-span-2 text-sm sm:order-none sm:col-span-1 sm:text-right">
              {e.hash ? <TxLink tx={{ hash: e.hash, label: "tx" }} /> : <span className="text-muted">request open</span>}
            </span>
          </div>
          {receipts && <DecisionReceipt receipt={recordReceipt(e, ctx)} stepsOnly />}
        </li>
      ))}
    </ul>
  );
}
