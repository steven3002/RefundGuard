import { nativeAddress } from "bowline";

/** QoreChain testnet REST; it answers browsers directly (CORS open). */
export const REST = "https://api-testnet.qore.host";
export const COSMOS_CHAIN_ID = "qorechain-diana";

export function explorerTx(hash: string): string {
  return `https://explore.qore.network/tx/${hash}`;
}

/** One `MsgExecuteEVM` the agent account relayed: an instant refund from the merchant's account, or a refused one. */
export interface AgentExecution {
  hash: string;
  time: string;
  /** The value the request carried, in wei. */
  valueWei: bigint;
  orderId: number | null;
  success: boolean;
  reason: string;
}

interface TxResponse {
  txhash: string;
  timestamp: string;
  code: number;
  events?: Array<{ type: string; attributes: Array<{ key: string; value: string }> }>;
  tx?: { body?: { messages?: Array<Record<string, unknown>> } };
}

function orderIdFromData(data: unknown): number | null {
  if (typeof data !== "string" || !data) return null;
  const bin = atob(data);
  if (bin.length < 36) return null;
  let n = 0n;
  for (let i = 4; i < 36; i++) n = (n << 8n) | BigInt(bin.charCodeAt(i));
  return Number(n);
}

/** The agent's relayed executions, newest first, from the chain's transaction index. */
export async function fetchAgentExecutions(agentAccount: string, limit = 50): Promise<AgentExecution[]> {
  const query = `message.action='/qorechain.abstractaccount.v1.MsgExecuteEVM' AND message.sender='${nativeAddress(agentAccount)}'`;
  const url = `${REST}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(query)}&order_by=ORDER_BY_DESC&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The chain's transaction index answered HTTP ${res.status}.`);
  const body = (await res.json()) as { tx_responses?: TxResponse[] };
  return (body.tx_responses ?? []).map((t) => {
    const msg = t.tx?.body?.messages?.[0] ?? {};
    const failed = t.events?.find((e) => e.type === "abstractaccount_execution_failed");
    return {
      hash: t.txhash,
      time: t.timestamp,
      valueWei: BigInt(String(msg.value ?? "0") || "0"),
      orderId: orderIdFromData(msg.data),
      success: t.code === 0 && !failed,
      reason: failed?.attributes.find((a) => a.key === "reason")?.value ?? (t.code === 0 ? "" : `code ${t.code}`),
    };
  });
}

export interface AgentStatus {
  ok: boolean;
  reply?: string;
  agentAccount: string;
  agentKey: string;
  merchant: string;
  paused: boolean;
  link: { expiryUnix: string; revoked: boolean; permissions: string[] } | null;
  rule: { perTxUqor: string; dailyUqor: string; allowedEvmCalls: string[] } | null;
  window: { live: boolean; remainingBlocks: string; remainingTxs: string; remainingValueUqor: string; allowedTargets: string[] } | null;
  agentBalanceUqor: string;
  reserveWei: string;
  openRequests: Array<{ id: number; orderId: number; amountWei: string; atUnix: number }>;
}

export async function fetchAgentStatus(): Promise<AgentStatus> {
  const res = await fetch("/api/status");
  const body = (await res.json().catch(() => null)) as AgentStatus | null;
  if (!body?.ok) throw new Error(body?.reply ?? "The agent's status can't be read right now.");
  return body;
}

/** Posts JSON to one of the app's API routes and returns its JSON answer, whatever the status. */
export async function postApi<T extends { ok: boolean; reply?: string }>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = (await res.json().catch(() => null)) as T | null;
  return body ?? ({ ok: false, reply: `The server answered HTTP ${res.status}.` } as T);
}
