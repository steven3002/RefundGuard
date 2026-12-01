import { buildRecord, type RecordEntry } from "./activity.js";
import { useChainFacts } from "./direct.js";
import { lastFailed, useAgentStatus, useEventTimes, useExecutions, useVaultEvents } from "./live.js";

/**
 * The agent's record from every source, with what couldn't be read named, so a missing source is never
 * shown as "nothing happened".
 */
export function useRecord() {
  const status = useAgentStatus();
  const facts = useChainFacts(lastFailed(status));
  const executions = useExecutions();
  const events = useVaultEvents();
  const hashes = [...(events.data?.decisions.map((d) => d.hash) ?? []), ...(events.data?.approved.map((a) => a.hash) ?? [])];
  const times = useEventTimes(hashes);
  const source = status.data ?? facts.data;
  const perTxUqor = source?.rule ? BigInt(source.rule.perTxUqor) : undefined;
  const dailyUqor = source?.rule ? BigInt(source.rule.dailyUqor) : undefined;
  const entries: RecordEntry[] = buildRecord({
    executions: executions.data?.items,
    events: events.data,
    times: times.data,
    openRequests: source?.openRequests,
    perTxUqor,
  });
  const missing = {
    executions: lastFailed(executions),
    events: lastFailed(events),
    requests: !source && (lastFailed(status) ? lastFailed(facts) : false),
  };
  const loading = executions.isPending || events.isPending || (!source && !missing.requests);
  const retry = () => {
    void executions.refetch();
    void events.refetch();
    void status.refetch();
  };
  return { entries, perTxUqor, dailyUqor, loading, missing, complete: executions.data?.complete ?? true, retry, times: times.data };
}

/** The agent's limits and open requests: from the status route, or from the chain when it doesn't answer. */
export function useRuleAndRequests() {
  const status = useAgentStatus();
  const facts = useChainFacts(lastFailed(status));
  const source = status.data ?? facts.data;
  return {
    perTxUqor: source?.rule ? BigInt(source.rule.perTxUqor) : undefined,
    dailyUqor: source?.rule ? BigInt(source.rule.dailyUqor) : undefined,
    openRequests: source?.openRequests,
    reserveWei: source?.reserveWei,
    paused: source?.paused,
    status: status.data,
    statusError: lastFailed(status),
    loading: !source && (status.isPending || (lastFailed(status) && facts.isPending)),
    failed: !source && lastFailed(status) && lastFailed(facts),
  };
}
