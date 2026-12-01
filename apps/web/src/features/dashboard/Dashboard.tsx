import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { formatEther, type Abi } from "viem";
import { usePublicClient } from "wagmi";

import { createVaultEventScanner } from "../../chain/events.js";
import { AGENT_ACCOUNT, DEPLOY_BLOCK, VAULT_ADDRESS, vaultAbi } from "../../chain/generated/contracts.js";
import { explorerTx, fetchAgentExecutions, fetchAgentStatus, refundedTodayUqor } from "../../chain/rest.js";
import { AddressFull } from "../../ui/AddressFull.js";
import { Notice } from "../../ui/Notice.js";

const DECISION_LABELS: Record<number, string> = {
  1: "Not the customer's order",
  2: "Already refunded",
  3: "Outside the refund window",
  4: "Refunds paused",
  5: "Instruction in chat",
  6: "Model unavailable",
  7: "Refused by the chain",
};

const UNKNOWN = "–";
const qor = (uqor: string | bigint) => `${(Number(BigInt(uqor)) / 1e6).toLocaleString("en", { maximumFractionDigits: 6 })} QOR`;
const reason = (e: unknown) => (e instanceof Error ? e.message : "could not be read");

export function Dashboard() {
  const client = usePublicClient();
  const status = useQuery({ queryKey: ["agent-status"], queryFn: fetchAgentStatus, refetchInterval: 15_000 });
  const executions = useQuery({ queryKey: ["executions", VAULT_ADDRESS], queryFn: () => fetchAgentExecutions(AGENT_ACCOUNT, VAULT_ADDRESS), refetchInterval: 15_000 });
  const scanner = useMemo(() => (client ? createVaultEventScanner(client, VAULT_ADDRESS, vaultAbi as Abi, DEPLOY_BLOCK) : null), [client]);
  const events = useQuery({ queryKey: ["vault-events", VAULT_ADDRESS], queryFn: () => scanner!.scan(), enabled: !!scanner && DEPLOY_BLOCK > 0n, refetchInterval: 30_000 });

  const s = status.data;
  const exec = executions.data;
  const failed = exec?.items.filter((x) => !x.success) ?? [];
  const expiry = s?.link ? new Date(Number(s.link.expiryUnix) * 1000) : null;
  const floatLow = s?.rule ? BigInt(s.floatBalanceUqor) < BigInt(s.rule.perTxUqor) : false;

  return (
    <>
      <h2>Dashboard</h2>
      <p className="hint">Every figure is read from QoreChain testnet: the agent's rule and window, the vault, and the chain's transaction index. A figure that could not be read shows {UNKNOWN}, never zero.</p>
      {status.error && <Notice kind="refused">The agent's status could not be read: {reason(status.error)}</Notice>}
      {executions.error && <Notice kind="refused">The agent's executions could not be read: {reason(executions.error)}</Notice>}
      {events.error && <Notice kind="refused">The vault's recorded decisions could not be read: {reason(events.error)}</Notice>}
      {exec && !exec.complete && <Notice kind="warn">There are more agent executions than can be read at once: the figures below count only the newest {exec.items.length}.</Notice>}
      {s && !s.deployment.ok && <Notice kind="refused">The backend's settings do not match the deployed contracts: {s.deployment.problem}</Notice>}
      {s?.rule && !s.rule.allowsThisVault && <Notice kind="refused">The agent's rule on chain does not allow this vault's refund function, so instant refunds will be refused. Link the agent again with the setup tool.</Notice>}
      {s && !s.rule && <Notice kind="refused">The agent has no spending rule on chain, so instant refunds will be refused.</Notice>}
      {s?.window && !s.window.coversThisVault && <Notice kind="warn">The agent's window does not list this vault; the backend renews it on the next request.</Notice>}
      {s?.link && s.link.activeEntries > 1 && <Notice kind="warn">The agent key has {s.link.activeEntries} active links. Revoke them and link once.</Notice>}
      {s && floatLow && <Notice kind="warn">The refund float is below one refund's cap: instant refunds can fail until it is topped up.</Notice>}
      <div className="grid stats">
        <div className="card">
          <h4>Instant refunds today (UTC)</h4>
          <p className="big">{exec ? qor(refundedTodayUqor(exec.items)) : UNKNOWN}</p>
          <p>of {s?.rule ? qor(s.rule.dailyUqor) : UNKNOWN} a day, at most {s?.rule ? qor(s.rule.perTxUqor) : UNKNOWN} each (chain rule)</p>
        </div>
        <div className="card">
          <h4>Waiting for approval</h4>
          <p className="big">{s ? s.openRequests.length : UNKNOWN}</p>
          <p>reserve {s ? `${formatEther(BigInt(s.reserveWei))} QOR` : UNKNOWN}</p>
        </div>
        <div className="card">
          <h4>Blocked attempts</h4>
          <p className="big">{events.data && exec ? events.data.decisions.length + failed.length : UNKNOWN}</p>
          <p>{events.data ? events.data.decisions.length : UNKNOWN} refused by code, {exec ? failed.length : UNKNOWN} by the chain</p>
        </div>
        <div className="card">
          <h4>Agent's link</h4>
          <p className="big">{!s ? UNKNOWN : !s.link ? "none" : s.link.state}</p>
          <p>{expiry ? `expires ${expiry.toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}</p>
        </div>
        <div className="card">
          <h4>Agent's window</h4>
          <p className="big">{!s ? UNKNOWN : !s.window ? "none" : s.window.live ? "live" : "closed"}</p>
          <p>{s?.window ? `${s.window.remainingBlocks} blocks, ${s.window.remainingTxs} transactions, ${qor(s.window.remainingValueUqor)} fees left` : "renewed by the agent when needed"}</p>
        </div>
        <div className="card">
          <h4>Refunds</h4>
          <p className="big">{s ? (s.paused ? "paused" : "running") : UNKNOWN}</p>
          <p>float {s ? qor(s.floatBalanceUqor) : UNKNOWN} · agent fees {s ? qor(s.agentBalanceUqor) : UNKNOWN}</p>
        </div>
      </div>
      {s && (
        <p>
          Agent account <AddressFull address={s.agentAccount} /> · float account <AddressFull address={s.refunder} /> · vault <AddressFull address={VAULT_ADDRESS} />
        </p>
      )}
      <h3>Agent executions (instant refunds and chain refusals)</h3>
      <table>
        <thead><tr><th>Time (UTC)</th><th>Order</th><th>Value</th><th>Result</th><th></th></tr></thead>
        <tbody>
          {(exec?.items ?? []).slice(0, 50).map((x) => (
            <tr key={x.hash} className={x.success ? "" : "refused"}>
              <td>{x.time.slice(0, 19).replace("T", " ")}</td>
              <td>{x.orderId === null ? "–" : `#${x.orderId}`}</td>
              <td>{formatEther(x.valueWei)} QOR</td>
              <td>{x.success ? "refunded" : `refused: ${x.reason}`}</td>
              <td><a href={explorerTx(x.hash)} target="_blank" rel="noreferrer">tx</a></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Decisions recorded on chain</h3>
      <table>
        <thead><tr><th>Order</th><th>Reason</th><th></th></tr></thead>
        <tbody>
          {(events.data?.decisions ?? []).slice(0, 50).map((d, i) => (
            <tr key={`${d.hash}-${i}`}><td>{d.orderId === 0n ? "–" : `#${d.orderId}`}</td><td>{DECISION_LABELS[d.code] ?? `code ${d.code}`}</td><td><a href={explorerTx(d.hash)} target="_blank" rel="noreferrer">tx</a></td></tr>
          ))}
        </tbody>
      </table>
      <h3>Approved refunds paid from the reserve</h3>
      <table>
        <thead><tr><th>Order</th><th>Amount</th><th></th></tr></thead>
        <tbody>
          {(events.data?.approved ?? []).map((a) => (
            <tr key={a.hash}><td>#{a.orderId.toString()}</td><td>{formatEther(a.amount)} QOR</td><td><a href={explorerTx(a.hash)} target="_blank" rel="noreferrer">tx</a></td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
