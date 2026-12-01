import type { ReactNode } from "react";

import type { AgentExecution, AgentStatus } from "../../chain/rest.js";
import { DecisionReceipt } from "../../ui/DecisionReceipt.js";
import { CompactMeterView, GuardrailMeter, GuardrailMeterView, useNow } from "../../ui/GuardrailMeter.js";
import { meterState, type MeterState } from "../../ui/meterModel.js";
import { chatReceipt } from "../../ui/receiptModel.js";
import { PREVIEW_EXTRAS } from "./previewExtras.js";

/**
 * Development only (not in the production build): every state of the key visuals and screens, drawn
 * from fixtures so they can be checked by eye. Nothing here is live or real.
 */
const QOR = 10n ** 18n;
const T = (h: number, m: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m)).toISOString();
};
const x = (hash: string, qor: number, time: string, success = true, orderId = 12): AgentExecution => ({ hash, time, valueWei: BigInt(qor) * QOR, orderId, success, reason: "" });
const status = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  ok: true,
  agentAccount: "0x0000000000000000000000000000000000000001",
  agentKey: "0x01",
  merchant: "0x0000000000000000000000000000000000000002",
  refunder: "0x0000000000000000000000000000000000000003",
  vault: "0x0000000000000000000000000000000000000004",
  deployment: { ok: true },
  paused: false,
  link: { state: "active", expiryUnix: String(Math.floor(Date.now() / 1000) + 29 * 86400), permissions: [], activeEntries: 1 },
  rule: { perTxUqor: "5000000", dailyUqor: "20000000", allowedEvmCalls: [], allowsThisVault: true },
  window: null,
  agentBalanceUqor: "1000000",
  floatBalanceUqor: "4000000",
  reserveWei: (10n * QOR).toString(),
  openRequests: [{ id: 1, orderId: 14, amountWei: (8n * QOR).toString(), atUnix: Math.floor(Date.now() / 1000) - 720 }],
  ...over,
});

function fixtures(now: number): Array<[string, MeterState]> {
  const base = { deployed: true, statusPending: false, statusError: false, refusedByCode: 3, nowMs: now };
  const three = { items: [x("0xa1", 2, T(0, 20)), x("0xa2", 2, T(0, 41)), x("0xa3", 3, T(1, 2)), x("0xf1", 6, T(1, 30), false)], complete: true };
  const full = { items: Array.from({ length: 10 }, (_, i) => x(`0xb${i}`, 2, T(0, i * 5))), complete: true };
  return [
    ["Normal", meterState({ ...base, status: status(), executions: three })],
    ["Empty", meterState({ ...base, status: status({ openRequests: [] }), executions: { items: [], complete: true }, refusedByCode: 0 })],
    ["Nearly used", meterState({ ...base, status: status(), executions: { items: full.items.slice(0, 8), complete: true } })],
    ["Limit reached", meterState({ ...base, status: status(), executions: full })],
    ["Partial: today's refunds couldn't be read", meterState({ ...base, status: status(), executions: undefined, refusedByCode: null })],
    ["Paused", meterState({ ...base, status: status({ paused: true }), executions: three })],
    ["Access ended", meterState({ ...base, status: status({ link: null }), executions: three })],
    ["Loading", meterState({ ...base, statusPending: true })],
    ["Error", meterState({ ...base, statusError: true })],
    ["Not deployed", meterState({ ...base, deployed: false })],
  ];
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="display text-3xl">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function StatesPreview() {
  const now = useNow(1000);
  const ctx = { message: "Please refund order 12, it arrived damaged", perTxUqor: 5_000_000n, dailyUqor: 20_000_000n };
  const receipts: Array<[string, ReturnType<typeof chatReceipt>]> = [
    ["Instant refund", chatReceipt({ ok: true, action: "refund", orderId: 12, txHash: "0xdemo1" }, "refunded", ctx)],
    ["Sent to the owner", chatReceipt({ ok: true, action: "escalate", orderId: 14, txHash: "0xdemo2" }, "over_cap", ctx)],
    ["Refused by code (instruction)", chatReceipt({ ok: true, action: "refused", decisionTx: "0xdemo3" }, "instruction", ctx)],
    ["Refused by the chain (daily limit)", chatReceipt({ ok: true, action: "refused", orderId: 12, txHash: "0xdemo4", decisionTx: "0xdemo5" }, "dailyLimit", ctx)],
    ["Refused, not recorded (no orders)", chatReceipt({ ok: true, action: "refused", orderId: null }, "not_your_order", ctx)],
  ];
  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-8">
      <p className="pill bg-yellow font-bold">Demo data · development only</p>
      <h1 className="display mt-4 text-5xl">Every state</h1>
      <p className="mt-2 max-w-prose text-muted">Fixtures for checking the design. None of these numbers is live.</p>
      <Section title="Guardrail meter, live">
        <div className="max-w-xl">
          <GuardrailMeter ownerView />
        </div>
      </Section>
      <Section title="Guardrail meter, every state">
        <div className="grid gap-6 lg:grid-cols-2">
          {fixtures(now).map(([label, state]) => (
            <div key={label}>
              <p className="label mb-2 text-muted">{label}</p>
              <GuardrailMeterView state={state} updatedAt={now - 4000} now={now} onRetry={() => undefined} />
              <div className="mt-3 rounded-card bg-panel p-4">
                <CompactMeterView state={state} />
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Decision receipt">
        <div className="grid gap-6 lg:grid-cols-2">
          {receipts.map(([label, r]) => (
            <div key={label}>
              <p className="label mb-2 text-muted">{label}</p>
              {r && <DecisionReceipt receipt={r} open />}
            </div>
          ))}
        </div>
      </Section>
      {PREVIEW_EXTRAS.map(([title, node]) => (
        <Section key={title} title={title}>
          {node}
        </Section>
      ))}
    </div>
  );
}
