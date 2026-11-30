import { useQuery } from "@tanstack/react-query";
import { formatEther } from "viem";
import { usePublicClient } from "wagmi";

import { AGENT_ACCOUNT, DEPLOY_BLOCK, VAULT_ADDRESS, vaultAbi } from "../../chain/generated/contracts.js";
import { explorerTx, fetchAgentExecutions, fetchAgentStatus } from "../../chain/rest.js";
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

const SPAN = 10_000n;
const qor = (uqor: string | bigint) => `${(Number(BigInt(uqor)) / 1e6).toLocaleString("en", { maximumFractionDigits: 6 })} QOR`;
const startOfUtcDay = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime();

/** The vault's Decision and approved Refunded events, read in spans the RPC accepts. */
function useVaultEvents() {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["vault-events"],
    enabled: !!client && DEPLOY_BLOCK > 0n,
    refetchInterval: 20_000,
    queryFn: async () => {
      const latest = await client!.getBlockNumber();
      const decisions: Array<{ orderId: bigint; code: number; hash: string }> = [];
      const approved: Array<{ orderId: bigint; amount: bigint; hash: string }> = [];
      for (let from = DEPLOY_BLOCK; from <= latest; from += SPAN) {
        const to = from + SPAN - 1n > latest ? latest : from + SPAN - 1n;
        const logs = await client!.getContractEvents({ address: VAULT_ADDRESS, abi: vaultAbi, fromBlock: from, toBlock: to });
        for (const l of logs) {
          const args = l.args as Record<string, unknown>;
          if (l.eventName === "Decision") decisions.push({ orderId: args.orderId as bigint, code: Number(args.code), hash: l.transactionHash });
          if (l.eventName === "Refunded" && args.approved) approved.push({ orderId: args.orderId as bigint, amount: args.amount as bigint, hash: l.transactionHash });
        }
      }
      return { decisions: decisions.reverse(), approved: approved.reverse() };
    },
  });
}

export function Dashboard() {
  const status = useQuery({ queryKey: ["agent-status"], queryFn: fetchAgentStatus, refetchInterval: 10_000 });
  const executions = useQuery({ queryKey: ["executions"], queryFn: () => fetchAgentExecutions(AGENT_ACCOUNT), refetchInterval: 10_000 });
  const events = useVaultEvents();

  const today = startOfUtcDay();
  const instantToday = (executions.data ?? []).filter((x) => x.success && Date.parse(x.time) >= today);
  const spentTodayUqor = instantToday.reduce((sum, x) => sum + x.valueWei / 1_000_000_000_000n, 0n);
  const failed = (executions.data ?? []).filter((x) => !x.success);
  const s = status.data;
  const expiry = s?.link ? new Date(Number(s.link.expiryUnix) * 1000) : null;

  return (
    <>
      <h2>Dashboard</h2>
      <p className="hint">Every figure is read from QoreChain testnet: the agent's rule and window, the vault, and the chain's transaction index.</p>
      {status.error && <Notice kind="refused">{(status.error as Error).message}</Notice>}
      <div className="grid stats">
        <div className="card"><h4>Instant refunds today (UTC)</h4><p className="big">{qor(spentTodayUqor)}</p><p>of {s?.rule ? qor(s.rule.dailyUqor) : "…"} a day, at most {s?.rule ? qor(s.rule.perTxUqor) : "…"} each (chain rule)</p></div>
        <div className="card"><h4>Waiting for approval</h4><p className="big">{s ? s.openRequests.length : "…"}</p><p>reserve {s ? `${formatEther(BigInt(s.reserveWei))} QOR` : "…"}</p></div>
        <div className="card"><h4>Blocked attempts</h4><p className="big">{(events.data?.decisions.length ?? 0) + failed.length}</p><p>{events.data?.decisions.length ?? 0} refused by code, {failed.length} by the chain</p></div>
        <div className="card">
          <h4>Agent's link</h4>
          <p className="big">{!s ? "…" : !s.link ? "none" : s.link.revoked ? "revoked" : expiry! < new Date() ? "expired" : "active"}</p>
          <p>{expiry ? `expires ${expiry.toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}</p>
        </div>
        <div className="card">
          <h4>Agent's window</h4>
          <p className="big">{!s ? "…" : !s.window ? "none" : s.window.live ? "live" : "closed"}</p>
          <p>{s?.window ? `${s.window.remainingBlocks} blocks, ${s.window.remainingTxs} transactions, ${qor(s.window.remainingValueUqor)} fees left` : "renewed by the agent when needed"}</p>
        </div>
        <div className="card"><h4>Refunds</h4><p className="big">{s ? (s.paused ? "paused" : "running") : "…"}</p><p>agent balance {s ? qor(s.agentBalanceUqor) : "…"}</p></div>
      </div>
      {s && (
        <p>
          Agent account <AddressFull address={s.agentAccount} /> · vault <AddressFull address={VAULT_ADDRESS} />
        </p>
      )}
      <h3>Agent executions (instant refunds and chain refusals)</h3>
      {executions.error && <Notice kind="refused">{(executions.error as Error).message}</Notice>}
      <table>
        <thead><tr><th>Time (UTC)</th><th>Order</th><th>Value</th><th>Result</th><th></th></tr></thead>
        <tbody>
          {(executions.data ?? []).map((x) => (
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
          {(events.data?.decisions ?? []).map((d, i) => (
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
