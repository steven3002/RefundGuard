import { CircleCheck, CircleSlash, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type Kind = "info" | "ok" | "refused" | "warn";

const STYLE: Record<Kind, { box: string; icon: LucideIcon; iconColor: string; word: string }> = {
  info: { box: "bg-panel", icon: Info, iconColor: "text-ink", word: "Note" },
  ok: { box: "bg-held-tint", icon: CircleCheck, iconColor: "text-held", word: "Done" },
  refused: { box: "bg-danger-tint", icon: CircleSlash, iconColor: "text-danger", word: "Refused" },
  warn: { box: "bg-attention-tint", icon: TriangleAlert, iconColor: "text-attention", word: "Needs attention" },
};

/**
 * A plain-English status or refusal message, with an icon and a word as well as a colour.
 * `role="status"` by default; `alert` only right after an action the person just took has failed.
 */
export function Notice({ kind = "info", alert = false, action, children }: { kind?: Kind; alert?: boolean; action?: ReactNode; children: ReactNode }) {
  const s = STYLE[kind];
  const Icon = s.icon;
  return (
    <div className={`my-3 flex flex-wrap items-start gap-x-3 gap-y-2 rounded-[18px] px-4 py-3 text-sm text-ink ${s.box}`} role={alert ? "alert" : "status"}>
      <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${s.iconColor}`} />
      <div className="min-w-0 flex-1 basis-56">
        <span className="sr-only">{s.word}: </span>
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
