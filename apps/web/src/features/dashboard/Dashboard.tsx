import { signText } from "bowline";
import { ArrowRight, CircleCheck, Pause, Play, RotateCw, TriangleAlert, UserRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "wagmi";

import { todayCounts } from "../../chain/activity.js";
import { MERCHANT_ADDRESS, VAULT_ADDRESS } from "../../chain/generated/contracts.js";
import { useEventTimes, useExecutions, useVaultEvents } from "../../chain/live.js";
import { COSMOS_CHAIN_ID, postApi, type AgentStatus } from "../../chain/rest.js";
import { useRecord, useRuleAndRequests } from "../../chain/useRecord.js";
import { AddressFull } from "../../ui/AddressFull.js";
import { TxLink } from "../../ui/DecisionReceipt.js";
import { duration, qorFromUqor, qorFromWei, utcDate } from "../../ui/format.js";
import { GuardrailMeter, useNow } from "../../ui/GuardrailMeter.js";
import { Notice } from "../../ui/Notice.js";
import { refusalMessage } from "../../ui/refusals.js";
import { StatusChip, StatusIcon } from "../../ui/StatusChip.js";
import { RecordBody } from "../landing/Landing.js";
import { expiryIn, pauseText, randomNonce } from "../console/approvalText.js";

const UNKNOWN = "–";

/** Warnings the status route can raise about the deployment, the agent's rule, window, link and float. */
export function statusWarnings(s: AgentStatus): string[] {
  const out: string[] = [];
  if (!s.deployment.ok) out.push(`The backend's settings do not match the deployed contracts: ${s.deployment.problem}`);
  if (s.rule && !s.rule.allowsThisVault) out.push("The agent's rule on chain does not allow this vault's refund function, so instant refunds will be refused. Link the agent again with the setup tool.");
  if (!s.rule) out.push("The agent has no spending rule on chain, so instant refunds will be refused.");
  if (s.window && !s.window.coversThisVault) out.push("The agent's window does not list this vault; the backend renews it on the next request.");
  if (s.link && s.link.activeEntries > 1) out.push(`The agent key has ${s.link.activeEntries} active links. Revoke them and link once.`);
  if (s.rule && BigInt(s.floatBalanceUqor) < BigInt(s.rule.perTxUqor)) out.push("The refund float is below one refund's cap: instant refunds can fail until it is topped up.");
  return out;
}

export function useIsOwner() {
  const { address } = useAccount();
  return { address, isOwner: !!address && address.toLowerCase() === MERCHANT_ADDRESS.toLowerCase() };
}

export function ViewerBanner() {
  const { address, isOwner } = useIsOwner();
  if (isOwner)
    return (
      <p className="flex items-center gap-2 text-sm font-semibold">
        <StatusIcon status="held" />
        Viewing as the shop owner
      </p>
    );
  return (
    <p className="flex items-start gap-2 text-sm">
      <UserRound aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        You're viewing as a guest{address ? "" : " (no wallet connected)"}. Only the shop owner's signature can approve or pause.
      </span>
    </p>
  );
}

function PauseControl({ paused }: { paused: boolean }) {
  const { address, isOwner } = useIsOwner();
  const client = useQueryClient();
  const [busy, setBusy] = useState<"sign" | "send" | null>(null);
  const [confirmResume, setConfirmResume] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; reply?: string; txHash?: string } | null>(null);

  async function setPaused(next: boolean) {
    if (!address) return;
    setResult(null);
    setConfirmResume(false);
    setBusy("sign");
    try {
      const text = pauseText({ vault: VAULT_ADDRESS, paused: next, nonce: randomNonce(), expiry: expiryIn(3600) });
      const signed = await signText({ chainId: COSMOS_CHAIN_ID, signer: address, text });
      setBusy("send");
      const answer = await postApi<{ ok: boolean; reply?: string; txHash?: string }>("/api/instruct", { text, signature: signed.raw });
      setResult(answer.reply || answer.ok ? answer : { ok: false, reply: "The agent's service isn't reachable right now, so the signed text wasn't sent. Nothing changed." });
      void client.invalidateQueries({ queryKey: ["agent-status"] });
      void client.invalidateQueries({ queryKey: ["chain-facts"] });
    } catch (err) {
      setResult({ ok: false, reply: refusalMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  if (!isOwner) return <span className="pill bg-paper text-muted ring-1 ring-control">Owner only: pause and resume</span>;
  return (
    <div>
      {confirmResume ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Resume refunds? The agent can refund again within its limits.</span>
          <button type="button" className="btn-primary" onClick={() => void setPaused(false)}>
            Resume
          </button>
          <button type="button" className="btn-secondary" onClick={() => setConfirmResume(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className={paused ? "btn-primary" : "btn-secondary"} disabled={!!busy} onClick={() => (paused ? setConfirmResume(true) : void setPaused(true))}>
          {paused ? <Play aria-hidden="true" className="h-4 w-4" /> : <Pause aria-hidden="true" className="h-4 w-4" />}
          {busy === "sign" ? "Sign in QoreX…" : busy === "send" ? "Sending to the vault…" : paused ? "Resume refunds" : "Pause refunds"}
        </button>
      )}
      {result && (
        <Notice kind={result.ok ? "ok" : "refused"} alert={!result.ok}>
          {result.ok ? "Done on chain. The vault checked your signature." : result.reply} {result.txHash && <TxLink tx={{ hash: result.txHash, label: "Transaction" }} />}
        </Notice>
      )}
    </div>
  );
}

function StatusStrip({ s, paused, now }: { s?: AgentStatus; paused?: boolean; now: number }) {
  const expiry = s?.link ? Number(s.link.expiryUnix) * 1000 : null;
  const ended = s ? !s.link || s.link.state !== "active" || (expiry !== null && expiry <= now) : null;
  const soon = expiry !== null && !ended && expiry - now < 7 * 86_400_000;
  return (
    <section aria-label="Agent status" className="flex flex-col gap-4 rounded-card bg-panel p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
      <ul className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
        <li className="flex items-center gap-2 font-semibold">
          {paused === undefined ? (
            <span className="text-muted">Running or paused: couldn't be read</span>
          ) : paused ? (
            <>
              <Pause aria-hidden="true" className="h-4 w-4 text-checking" /> Paused: the agent can't refund until you resume
            </>
          ) : (
            <>
              <CircleCheck aria-hidden="true" className="h-4 w-4 text-held" /> Refunds running
            </>
          )}
        </li>
        <li className="flex items-center gap-2">
          {ended === null ? (
            <span className="text-muted">The agent's access couldn't be checked</span>
          ) : ended ? (
            <>
              <StatusIcon status="refused" /> <span className="font-semibold text-danger">The agent's access has ended.</span> Re-link it with the setup tool.
            </>
          ) : soon ? (
            <>
              <StatusIcon status="attention" icon={TriangleAlert} />
              <span>
                The agent's access ends on {utcDate(expiry!)} (in {duration(expiry! - now)}). Re-link with the setup tool.
              </span>
            </>
          ) : (
            <>
              <StatusIcon status="held" /> Agent access until {utcDate(expiry!)} ({duration(expiry! - now)})
            </>
          )}
        </li>
        <li className="flex items-center gap-2">
          {!s ? (
            <span className="text-muted">Allowance window couldn't be read</span>
          ) : s.window?.live ? (
            <>
              <StatusIcon status="held" /> Allowance window open ({Number(s.window.remainingBlocks).toLocaleString("en")} blocks, {s.window.remainingTxs} transactions left)
            </>
          ) : (
            <>
              <StatusIcon status="checking" icon={RotateCw} /> No open allowance window; the agent opens one when it next acts
            </>
          )}
        </li>
      </ul>
      {paused !== undefined && <PauseControl paused={paused} />}
    </section>
  );
}

function Count({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-card bg-paper p-5 ring-1 ring-line">
      <p className="label text-muted">{label}</p>
      <p className="display mt-2 text-4xl">{value}</p>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </div>
  );
}

function Checklist({ s }: { s: AgentStatus }) {
  const rows: Array<[boolean, string]> = [
    [!!s.link && s.link.state === "active", s.link ? `Agent key linked (${s.link.state}) until ${utcDate(Number(s.link.expiryUnix) * 1000)}` : "Not linked. Run the setup tool's link step."],
    [!!s.rule?.allowsThisVault, s.rule ? `Limit: ${qorFromUqor(BigInt(s.rule.perTxUqor))} per refund, ${qorFromUqor(BigInt(s.rule.dailyUqor))} a day, RefundVault.refund only` : "No spending rule found."],
    [
      !!s.window?.live,
      s.window?.live
        ? `Window open: ${Number(s.window.remainingBlocks).toLocaleString("en")} blocks, ${s.window.remainingTxs} transactions, ${qorFromUqor(BigInt(s.window.remainingValueUqor))} fees left. The agent renews it.`
        : "No window. The agent opens one when it next acts, or run the setup tool's window step.",
    ],
    [BigInt(s.reserveWei) > 0n, BigInt(s.reserveWei) > 0n ? `Reserve ${qorFromWei(s.reserveWei)} for approved refunds` : "Reserve is empty: approved refunds will fail."],
    [!s.rule || BigInt(s.floatBalanceUqor) >= BigInt(s.rule.perTxUqor), `Refund float ${qorFromUqor(BigInt(s.floatBalanceUqor))} for instant refunds`],
    [BigInt(s.agentBalanceUqor) > 0n, `Agent account balance ${qorFromUqor(BigInt(s.agentBalanceUqor))} for fees`],
  ];
  return (
    <details className="rounded-card bg-panel p-5 sm:p-6">
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-bold">
        Setup checklist ({rows.filter((r) => r[0]).length} of {rows.length} ready)
      </summary>
      <ul className="mt-3 space-y-2 text-sm">
        {rows.map(([ok, text]) => (
          <li key={text} className="flex items-start gap-2">
            <StatusIcon status={ok ? "held" : "attention"} icon={ok ? undefined : TriangleAlert} className="mt-0.5 h-4 w-4" />
            <span>
              <span className="sr-only">{ok ? "Ready: " : "Needs attention: "}</span>
              {text}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <p className="label text-muted">Agent account</p>
          <AddressFull address={s.agentAccount} />
        </div>
        <div>
          <p className="label text-muted">Refund float account</p>
          <AddressFull address={s.refunder} />
        </div>
        <div>
          <p className="label text-muted">Vault</p>
          <AddressFull address={VAULT_ADDRESS} />
        </div>
      </div>
    </details>
  );
}

export function Dashboard() {
  const now = useNow(1000);
  const { status, statusError, paused, openRequests, reserveWei, perTxUqor } = useRuleAndRequests();
  const executions = useExecutions();
  const events = useVaultEvents();
  const times = useEventTimes(events.data?.decisions.map((d) => d.hash) ?? []);
  const record = useRecord();
  const counts = todayCounts({ executions: executions.data?.items, events: events.data, times: times.data, openRequests, nowMs: now });
  const refused = counts.refusedByCode === null || counts.refusedByChain === null ? null : counts.refusedByCode + counts.refusedByChain;
  const warnings = status ? statusWarnings(status) : [];
  const first = openRequests?.[0];
  const { isOwner } = useIsOwner();

  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label text-muted">Shop owner</p>
          <h1 className="display mt-3 text-5xl sm:text-6xl">Overview</h1>
        </div>
        <ViewerBanner />
      </div>
      {statusError && (
        <Notice kind="warn">The agent's status can't be read right now. Limits, pause and requests below are read from the chain directly; the agent's access and window can't be checked.</Notice>
      )}
      {executions.data && !executions.data.complete && (
        <Notice kind="warn">There are more agent transactions than can be read at once: today's figures count only the newest {executions.data.items.length}.</Notice>
      )}
      {warnings.map((w) => (
        <Notice key={w} kind="warn">
          {w}
        </Notice>
      ))}
      <div className="mt-6">
        <StatusStrip s={status} paused={paused} now={now} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <GuardrailMeter ownerView={isOwner} />
        <div className="flex flex-col gap-6">
          <section aria-labelledby="waiting" className="rounded-card bg-attention-tint p-6">
            <h2 id="waiting" className="label font-bold">
              Waiting for you
            </h2>
            {!openRequests ? (
              <p className="mt-3 text-sm text-muted">{statusError ? "The waiting refunds couldn't be read right now." : "Reading the waiting refunds…"}</p>
            ) : !first ? (
              <p className="mt-3 text-lg font-semibold">Nothing needs you right now.</p>
            ) : (
              <>
                <p className="display mt-3 text-4xl">
                  {openRequests.length} {openRequests.length === 1 ? "refund" : "refunds"}
                </p>
                <p className="mt-2 text-sm">
                  Next: order #{first.orderId} · {qorFromWei(first.amountWei)}
                  {perTxUqor !== undefined ? ` · over the ${qorFromUqor(perTxUqor)} per-refund limit` : ""} · asked {duration(now - first.atUnix * 1000)} ago
                </p>
                <Link to="/owner/approvals" className="btn-primary mt-4">
                  Review
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </>
            )}
            <p className="mt-4 text-sm text-muted">Reserve: {reserveWei ? qorFromWei(reserveWei) : UNKNOWN}</p>
          </section>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            <Count label="Refunded today" value={counts.refunded === null ? UNKNOWN : String(counts.refunded)} sub={counts.refundedUqor === null ? "couldn't be read" : qorFromUqor(counts.refundedUqor)} />
            <Count label="Sent to you today" value={counts.sent === null ? UNKNOWN : String(counts.sent)} sub="and still waiting" />
            <Count
              label="Refused today"
              value={refused === null ? UNKNOWN : String(refused)}
              sub={refused === null ? "couldn't be counted" : `${counts.refusedByCode} by code, ${counts.refusedByChain} by the chain`}
            />
          </div>
        </div>
      </div>
      <section aria-labelledby="latest" className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="latest" className="display text-4xl">
            Latest activity
          </h2>
          <Link to="/owner/activity" className="btn-secondary">
            See all
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-4">
          <RecordBody record={record} now={now} limit={5} />
        </div>
      </section>
      {status && (
        <div className="mt-10">
          <Checklist s={status} />
        </div>
      )}
      {!status && (
        <p className="mt-10">
          <StatusChip status="checking">Setup checklist needs the agent's status</StatusChip>
        </p>
      )}
    </div>
  );
}
