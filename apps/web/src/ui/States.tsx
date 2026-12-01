import { CloudOff, RotateCw, ServerOff } from "lucide-react";

/**
 * "Couldn't check" states. They say what didn't answer and offer Try again; they never stand in for
 * "no refunds" or "nothing blocked".
 */
const TEXT = {
  testnet: {
    title: "The testnet isn't answering right now.",
    body: "Nothing could be read from QoreChain, so nothing is shown here rather than a wrong number.",
    icon: CloudOff,
  },
  assistant: {
    title: "The assistant isn't reachable right now.",
    body: "Its service didn't answer. Nothing was paid or recorded. Your message is kept, so you can send it again.",
    icon: ServerOff,
  },
} as const;

export function Unreachable({ what, onRetry, compact = false }: { what: keyof typeof TEXT; onRetry?: () => void; compact?: boolean }) {
  const t = TEXT[what];
  const Icon = t.icon;
  return (
    <div role="status" className={`flex flex-wrap items-start gap-3 rounded-[18px] bg-panel ${compact ? "px-4 py-3" : "p-5 sm:p-6"}`}>
      <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-checking" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold">{t.title}</p>
        {!compact && <p className="mt-1 text-sm text-muted">{t.body}</p>}
      </div>
      {onRetry && (
        <button type="button" className="btn-secondary" onClick={onRetry}>
          <RotateCw aria-hidden="true" className="h-4 w-4" />
          Try again
        </button>
      )}
    </div>
  );
}
