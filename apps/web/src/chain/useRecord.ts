import { buildRecord, type RecordEntry } from "./activity.js";
import { useChainFacts } from "./direct.js";
import { useAgentStatus, useEventTimes, useExecutions, useVaultEvents } from "./live.js";

/**
 * The agent's record from every source, with what couldn't be read named, so a missing source is never
 * shown as "nothing happened".
 */
export function useRecord() {
  const status = useAgentStatus();
  const facts = useChainFacts(status.isError);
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
    executions: executions.isError,
    events: events.isError,
    requests: !source && (status.isError ? facts.isError : false),
  };
  const loading = executions.isPending || events.isPending || (!source && !missing.requests);
  const retry = () => {
    void executions.refetch();
    void events.refetch();
    void status.refetch();
  };
  return { entries, perTxUqor, dailyUqor, loading, missing, complete: executions.data?.complete ?? true, retry, times: times.data };
}
