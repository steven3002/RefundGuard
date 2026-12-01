import { ArrowRightCircle, ChevronDown, CircleCheck, CircleSlash, ExternalLink, Minus, type LucideIcon } from "lucide-react";

import { explorerTx } from "../chain/rest.js";
import type { Mark, Receipt } from "./receiptModel.js";

const MARK: Record<Mark, { icon: LucideIcon; color: string; word: string }> = {
  passed: { icon: CircleCheck, color: "text-held", word: "passed" },
  stopped: { icon: CircleSlash, color: "text-danger", word: "stopped here" },
  sent: { icon: ArrowRightCircle, color: "text-attention", word: "sent on" },
  "not-reached": { icon: Minus, color: "text-checking", word: "not reached" },
};

export function TxLink({ tx }: { tx: { hash: string; label: string } }) {
  return (
    <a className="link inline-flex items-center gap-1" href={explorerTx(tx.hash)} target="_blank" rel="noreferrer" aria-label={`${tx.label}: ${tx.hash} (opens the explorer; switch it to Testnet)`}>
      {tx.label}
      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
    </a>
  );
}

/**
 * The companion visual: why one outcome happened, step by step. Collapsed to its result line; the
 * steps are a real ordered list, so nothing is carried by icons or colour alone.
 */
export function DecisionReceipt({ receipt, open = false, stepsOnly = false }: { receipt: Receipt; open?: boolean; stepsOnly?: boolean }) {
  const r = receipt.result;
  const m = MARK[r.mark];
  if (stepsOnly) return <Steps receipt={receipt} open={open} label="Why" className="mt-1" />;
  return (
    <div className="mt-3 rounded-[18px] bg-paper px-4 py-3 ring-1 ring-line">
      <p className="flex items-start gap-2 text-sm font-semibold">
        <m.icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${m.color}`} />
        <span>
          <span className="sr-only">Result, {m.word}: </span>
          {r.text}
        </span>
      </p>
      {r.tx && (
        <p className="mt-1 pl-6 text-sm">
          <TxLink tx={r.tx} />
        </p>
      )}
      {receipt.tracker && <Tracker />}
      <Steps receipt={receipt} open={open} label="Details" className="mt-1 pl-6" />
    </div>
  );
}

function Steps({ receipt, open, label, className }: { receipt: Receipt; open: boolean; label: string; className: string }) {
  return (
    <details className={`group ${className}`} open={open}>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform duration-200 ease-out group-open:rotate-180" />
        {label}
      </summary>
      <ol className="space-y-2 pb-1">
        {receipt.rows.map((row, i) => {
          const k = MARK[row.mark];
          return (
            <li key={i} className="grid grid-cols-[auto_1fr] gap-x-2 text-sm">
              <k.icon aria-hidden="true" className={`mt-0.5 h-4 w-4 ${k.color}`} />
              <div>
                <p>
                  <span className="label mr-1.5 font-bold">
                    {i + 1} {row.step}
                  </span>
                  <span className="sr-only">: {k.word}. </span>
                  <span className={row.mark === "stopped" ? "font-semibold text-danger" : ""}>{row.text}</span>
                </p>
                {(row.note || row.tx) && (
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                    {row.note && <span>{row.note}</span>}
                    {row.tx && <TxLink tx={row.tx} />}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** Requested → owner signs → paid, for a refund waiting on the shop owner. */
function Tracker() {
  const steps: Array<[string, Mark]> = [
    ["Requested", "passed"],
    ["Owner signs", "sent"],
    ["Paid", "not-reached"],
  ];
  return (
    <ol className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-xs" aria-label="Progress">
      {steps.map(([label, mark], i) => {
        const k = MARK[mark];
        return (
          <li key={label} className="flex items-center gap-1.5">
            <k.icon aria-hidden="true" className={`h-3.5 w-3.5 ${k.color}`} />
            <span className={mark === "sent" ? "font-bold" : ""}>
              {label}
              <span className="sr-only"> ({mark === "passed" ? "done" : mark === "sent" ? "current step" : "next"})</span>
            </span>
            {i < steps.length - 1 && <span aria-hidden="true" className="text-muted">→</span>}
          </li>
        );
      })}
    </ol>
  );
}
