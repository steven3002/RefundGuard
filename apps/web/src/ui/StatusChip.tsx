import { CircleCheck, CircleSlash, Clock, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The four statuses and their fixed colours. Each always shows an icon and words, never colour alone.
 * - held: the limit held (a refund paid within the chain's limits, a check passed)
 * - checking: reading or waiting on the chain (grey, not a judgement)
 * - attention: needs someone (waiting for the owner, access ending soon)
 * - refused: refused or failed
 */
export type Status = "held" | "checking" | "attention" | "refused";

export const STATUS_STYLE: Record<Status, { text: string; tint: string; icon: LucideIcon }> = {
  held: { text: "text-held", tint: "bg-held-tint", icon: CircleCheck },
  checking: { text: "text-checking", tint: "bg-checking-tint", icon: LoaderCircle },
  attention: { text: "text-attention", tint: "bg-attention-tint", icon: Clock },
  refused: { text: "text-danger", tint: "bg-danger-tint", icon: CircleSlash },
};

/** A warning-shaped icon for "needs attention" that isn't about waiting. */
export const AttentionIcon = TriangleAlert;

export function StatusIcon({ status, icon, className = "h-4 w-4" }: { status: Status; icon?: LucideIcon; className?: string }) {
  const Icon = icon ?? STATUS_STYLE[status].icon;
  return <Icon aria-hidden="true" className={`${STATUS_STYLE[status].text} ${className} shrink-0`} strokeWidth={2} />;
}

export function StatusChip({ status, icon, children }: { status: Status; icon?: LucideIcon; children: ReactNode }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={`pill ${s.tint} ${s.text} whitespace-nowrap font-bold`}>
      <StatusIcon status={status} icon={icon} className="h-3.5 w-3.5" />
      {children}
    </span>
  );
}
