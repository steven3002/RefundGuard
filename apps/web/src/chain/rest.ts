import { nativeAddress } from "bowline";

/** QoreChain testnet REST; it answers browsers directly (CORS open). */
export const REST = "https://api-testnet.qore.host";
export const COSMOS_CHAIN_ID = "qorechain-diana";

export function explorerTx(hash: string): string {
  return `https://explore.qore.network/tx/${hash}`;
}

/** One `MsgExecuteEVM` the agent account relayed to this vault: an instant refund, or a refused one. */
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

/** `refund(uint256)`. */
export const REFUND_SELECTOR = "278ecde1";

/** The order id inside `refund(orderId)` call data (base64), or null when the data is not a refund call. */
export function orderIdFromData(data: unknown): number | null {
  if (typeof data !== "string" || !data) return null;
  let bin: string;
  try {
    bin = atob(data);
  } catch {
    return null;
  }
  if (bin.length < 36) return null;
  const selector = Array.from(bin.slice(0, 4), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  if (selector !== REFUND_SELECTOR) return null;
  let n = 0n;
  for (let i = 4; i < 36; i++) n = (n << 8n) | BigInt(bin.charCodeAt(i));
  return n > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(n);
}

const PAGE = 100;
/** Pages read at most: 2,000 executions. */
export const MAX_EXECUTION_PAGES = 20;

export interface AgentExecutions {
  items: AgentExecution[];
  /** False when there were more executions than could be read; every figure from `items` is then partial. */
  complete: boolean;
}

/**
 * The agent account's executions to this vault, newest first, read page by page from the chain's
 * transaction index. Executions to any other contract (an earlier deployment, a plain transfer) are not
 * this vault's and are left out. It throws when the index cannot be read, never returns a partial list
 * as if it were whole.
 */
export async function fetchAgentExecutions(
  agentAccount: string,
  vault: string,
  opts: { fetch?: typeof fetch; maxPages?: number } = {},
): Promise<AgentExecutions> {
  const f = opts.fetch ?? fetch;
  const maxPages = opts.maxPages ?? MAX_EXECUTION_PAGES;
  const query = encodeURIComponent(`message.action='/qorechain.abstractaccount.v1.MsgExecuteEVM' AND message.sender='${nativeAddress(agentAccount)}'`);
  const items: AgentExecution[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await f(`${REST}/cosmos/tx/v1beta1/txs?query=${query}&order_by=ORDER_BY_DESC&limit=${PAGE}&page=${page}`);
    if (!res.ok) throw new Error(`The chain's transaction index answered HTTP ${res.status}.`);
    const body = (await res.json()) as { tx_responses?: TxResponse[] };
    if (!Array.isArray(body.tx_responses)) throw new Error("The chain's transaction index answered in an unexpected shape.");
    for (const t of body.tx_responses) {
      const msg = t.tx?.body?.messages?.[0] ?? {};
      if (String(msg.to ?? "").toLowerCase() !== vault.toLowerCase()) continue;
      const failed = t.events?.find((e) => e.type === "abstractaccount_execution_failed");
      items.push({
        hash: t.txhash,
        time: t.timestamp,
        valueWei: BigInt(String(msg.value ?? "0") || "0"),
        orderId: orderIdFromData(msg.data),
        success: t.code === 0 && !failed,
        reason: failed?.attributes.find((a) => a.key === "reason")?.value ?? (t.code === 0 ? "" : `code ${t.code}`),
      });
    }
    if (body.tx_responses.length < PAGE) return { items, complete: true };
  }
  return { items, complete: false };
}

/** What the successful executions moved since 00:00 UTC, in uqor. */
export function refundedTodayUqor(items: readonly AgentExecution[], nowMs = Date.now()): bigint {
  const d = new Date(nowMs);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return items.filter((x) => x.success && Date.parse(x.time) >= midnight).reduce((sum, x) => sum + x.valueWei / 1_000_000_000_000n, 0n);
}

export interface AgentStatus {
  ok: boolean;
  reply?: string;
  agentAccount: string;
  agentKey: string;
  merchant: string;
  refunder: string;
  vault: string;
  deployment: { ok: true } | { ok: false; problem: string };
  paused: boolean;
  link: { state: "active" | "expired" | "revoked"; expiryUnix: string; permissions: string[]; activeEntries: number } | null;
  rule: { perTxUqor: string; dailyUqor: string; allowedEvmCalls: string[]; allowsThisVault: boolean } | null;
  window: { live: boolean; remainingBlocks: string; remainingTxs: string; remainingValueUqor: string; allowedTargets: string[]; coversThisVault: boolean } | null;
  agentBalanceUqor: string;
  floatBalanceUqor: string;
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
