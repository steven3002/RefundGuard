import type { ReactNode } from "react";

import { CrashPage, NotFound } from "../../app/ErrorPages.js";
import { Notice } from "../../ui/Notice.js";
import { shellNoticeText, type ShellNoticeId } from "../../ui/pageNotice.js";
import { Unreachable } from "../../ui/States.js";
import { StatusChip } from "../../ui/StatusChip.js";

const SHELL: Array<[ShellNoticeId, "info" | "warn"]> = [
  ["offline", "warn"],
  ["wrong-network", "warn"],
  ["not-deployed", "info"],
  ["no-qorex", "warn"],
];

function Frame({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-card ring-1 ring-line">{children}</div>;
}

/** Further sections for the development-only preview: statuses, page notices, error pages and states. */
export const PREVIEW_EXTRAS: Array<[string, ReactNode]> = [
  [
    "Status colours",
    <div key="status" className="flex flex-wrap gap-3">
      <StatusChip status="held">Refunded</StatusChip>
      <StatusChip status="checking">Checking</StatusChip>
      <StatusChip status="attention">Waiting for owner</StatusChip>
      <StatusChip status="refused">Refused</StatusChip>
    </div>,
  ],
  [
    "Page notices (one at a time, most important first)",
    <div key="shell">
      {SHELL.map(([id, kind]) => (
        <Notice key={id} kind={kind}>
          {shellNoticeText(id, 9800)}
        </Notice>
      ))}
    </div>,
  ],
  [
    "Couldn't check",
    <div key="unreachable" className="grid gap-4">
      <Unreachable what="testnet" onRetry={() => undefined} />
      <Unreachable what="testnet" compact onRetry={() => undefined} />
      <Unreachable what="assistant" onRetry={() => undefined} />
      <Notice kind="warn">Your message didn't reach the assistant. Nothing was paid.</Notice>
      <Notice kind="warn">This link names an order that isn't a whole number, so no order was chosen. Pick one of your orders below.</Notice>
      <Notice kind="info">Request #7 isn't waiting any more: it may already be paid, or it doesn't exist. Check the record.</Notice>
    </div>,
  ],
  [
    "Not found",
    <Frame key="404">
      <NotFound />
    </Frame>,
  ],
  [
    "Crash page",
    <Frame key="crash">
      <CrashPage />
    </Frame>,
  ],
];
