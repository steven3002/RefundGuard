import type { ReactNode } from "react";

/** A plain-English status or refusal message. */
export function Notice({ kind = "info", children }: { kind?: "info" | "ok" | "refused" | "warn"; children: ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "refused" || kind === "warn" ? "alert" : "status"}>
      {children}
    </div>
  );
}
