import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Abi, Hash, PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { createVaultEventScanner } from "./events.js";
import { AGENT_ACCOUNT, DEPLOY_BLOCK, VAULT_ADDRESS, vaultAbi } from "./generated/contracts.js";
import { fetchAgentExecutions, fetchAgentStatus } from "./rest.js";

/**
 * One set of live reads shared by every page (TanStack Query de-duplicates them by key):
 * - the agent's status from `/api/status` (rule, link, window, pause, reserve, open requests);
 * - the agent's executions to this vault from the chain's transaction index (instant refunds and the
 *   chain's refusals);
 * - the vault's `Decision` and approved `Refunded` events, scanned incrementally.
 * A failed read stays an error; it is never turned into an empty list or a zero.
 */
export function useAgentStatus() {
  return useQuery({ queryKey: ["agent-status"], queryFn: fetchAgentStatus, refetchInterval: 10_000, retry: 1 });
}

/**
 * Whether a query's last outcome was a failure. `isError` turns off while a failed query is being tried
 * again, which would make "couldn't read" notices flicker away and back.
 */
export function lastFailed(q: { errorUpdatedAt: number; dataUpdatedAt: number; isError: boolean }): boolean {
  return q.isError || q.errorUpdatedAt > q.dataUpdatedAt;
}

export function useExecutions() {
  return useQuery({
    queryKey: ["executions", VAULT_ADDRESS],
    queryFn: () => fetchAgentExecutions(AGENT_ACCOUNT, VAULT_ADDRESS),
    refetchInterval: 15_000,
    retry: 1,
  });
}

export function useVaultEvents() {
  const client = usePublicClient();
  const scanner = useMemo(() => (client ? createVaultEventScanner(client, VAULT_ADDRESS, vaultAbi as Abi, DEPLOY_BLOCK) : null), [client]);
  return useQuery({
    queryKey: ["vault-events", VAULT_ADDRESS],
    queryFn: () => scanner!.scan(),
    enabled: !!scanner && DEPLOY_BLOCK > 0n,
    refetchInterval: 30_000,
    retry: 1,
  });
}

/** Block times never change, so each transaction's time is read once per page load. */
const timeCache = new Map<string, number>();
const blockCache = new Map<bigint, number>();

/** The block time (ms) of each transaction, read with one receipt and one block per distinct block. */
export async function fetchTxTimes(client: Pick<PublicClient, "getTransactionReceipt" | "getBlock">, hashes: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const hash of hashes) {
    const cached = timeCache.get(hash);
    if (cached !== undefined) {
      out[hash] = cached;
      continue;
    }
    const receipt = await client.getTransactionReceipt({ hash: hash as Hash });
    let ms = blockCache.get(receipt.blockNumber);
    if (ms === undefined) {
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      ms = Number(block.timestamp) * 1000;
      blockCache.set(receipt.blockNumber, ms);
    }
    timeCache.set(hash, ms);
    out[hash] = ms;
  }
  return out;
}

/** At most this many recorded events get a time read; older ones are listed without one. */
export const MAX_TIMED_EVENTS = 60;

/** Times for the newest vault events (decisions and approved refunds). */
export function useEventTimes(hashes: readonly string[]) {
  const client = usePublicClient();
  const wanted = hashes.slice(0, MAX_TIMED_EVENTS);
  return useQuery({
    queryKey: ["tx-times", ...wanted],
    queryFn: () => fetchTxTimes(client!, wanted),
    enabled: !!client && wanted.length > 0,
    staleTime: Infinity,
    placeholderData: (previous) => previous,
    retry: 1,
  });
}
