import { deriveUnifiedAccount, fetchAuthenticators, fetchEvmWindow, fetchSpendingRules } from "@qorechain/sdk";
import { ed25519 } from "@noble/curves/ed25519.js";
import { createPublicClient, defineChain, http, parseAbi, toFunctionSelector, type Chain, type PublicClient } from "viem";

import { WEI_PER_UQOR, type OrderState } from "../checks/refundChecks.js";

export { WEI_PER_UQOR };
import type { AgentConfig, Hex20 } from "../config.js";
import { DeploymentMismatch, assertDeployment } from "./deployment.js";

export const SHOP_ABI = parseAbi([
  "function ordersOf(address payer) view returns (uint256[])",
  "function order(uint256 orderId) view returns ((address payer, uint64 itemId, uint64 paidAt, uint256 amount, uint256 refunded))",
]);

export const VAULT_ABI = parseAbi([
  "function paused() view returns (bool)",
  "function usedNonce(uint256) view returns (bool)",
  "function requestCount() view returns (uint256)",
  "function requests(uint256) view returns (uint256 orderId, uint256 amount, bytes32 reasonHash, uint64 at)",
  "function refund(uint256 orderId) payable",
  "function requestApproval(uint256 orderId, uint256 amount, bytes32 reasonHash) returns (uint256)",
  "function refundApproved(uint256 orderId, uint256 amount, uint256 nonce, uint256 expiry, bytes sig)",
  "function setPaused(bool paused, uint256 nonce, uint256 expiry, bytes sig)",
  "function recordDecision(uint256 orderId, uint8 code, bytes32 decisionHash)",
]);

export function chainOf(config: AgentConfig): Chain {
  return defineChain({
    id: 9800,
    name: "QoreChain Testnet",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [config.evmRpc] } },
  });
}

const clients = new Map<string, PublicClient>();
export function publicClientOf(config: AgentConfig): PublicClient {
  let c = clients.get(config.evmRpc);
  if (!c) {
    c = createPublicClient({ chain: chainOf(config), transport: http(config.evmRpc) }) as PublicClient;
    clients.set(config.evmRpc, c);
  }
  return c;
}

export async function readOrder(config: AgentConfig, orderId: number | bigint): Promise<OrderState> {
  const o = await publicClientOf(config).readContract({ address: config.shop, abi: SHOP_ABI, functionName: "order", args: [BigInt(orderId)] });
  return { orderId: Number(orderId), itemId: Number(o.itemId), payer: o.payer, amountWei: o.amount, refundedWei: o.refunded, paidAtUnix: Number(o.paidAt) };
}

/** Runs `work` over `items` with at most `size` in flight, keeping the order of the results. */
export async function inBatches<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
}

/** The customer's orders, read from the Shop (its `ordersOf` lists only orders they paid). */
export async function readOrders(config: AgentConfig, customer: Hex20): Promise<OrderState[]> {
  const ids = await publicClientOf(config).readContract({ address: config.shop, abi: SHOP_ABI, functionName: "ordersOf", args: [customer] });
  const orders = await inBatches(ids, 20, (id) => readOrder(config, id));
  return orders.filter((o) => o.payer.toLowerCase() === customer.toLowerCase());
}

export async function readPaused(config: AgentConfig): Promise<boolean> {
  return publicClientOf(config).readContract({ address: config.vault, abi: VAULT_ABI, functionName: "paused" });
}

/** The rule that binds the agent key on the float account: its enabled rule (the setup tool writes one, `agent`). */
export async function readRule(config: AgentConfig): Promise<{ perTxUqor: bigint; dailyUqor: bigint; allowedEvmCalls: string[] } | null> {
  const { rules } = await fetchSpendingRules({ rest: config.rest, address: config.refunderNative });
  const rule = rules.find((r) => r.enabled && r.id === "agent") ?? rules.find((r) => r.enabled);
  return rule ? { perTxUqor: rule.perTxLimit, dailyUqor: rule.dailyLimit, allowedEvmCalls: rule.allowedEvmCalls } : null;
}

export interface OpenRequest {
  id: number;
  orderId: number;
  amountWei: bigint;
  atUnix: number;
}

/** More requests than this cannot be listed in one read; the caller gets an error, never a partial list. */
export const MAX_REQUESTS_LISTED = 2_000;

/**
 * Every approval request whose order still has at least the requested amount left to refund. It reads
 * all of them (a busy period cannot push an old open request out of view) and throws when there are
 * more than {@link MAX_REQUESTS_LISTED}.
 */
export async function readOpenRequests(config: AgentConfig, client: Pick<PublicClient, "readContract"> = publicClientOf(config)): Promise<OpenRequest[]> {
  const count = Number(await client.readContract({ address: config.vault, abi: VAULT_ABI, functionName: "requestCount" }));
  if (count > MAX_REQUESTS_LISTED) throw new Error(`There are ${count} approval requests, more than can be listed at once.`);
  const ids = Array.from({ length: count }, (_, i) => count - i);
  const rows = await inBatches(ids, 10, async (id) => {
    const [orderId, amount, , at] = await client.readContract({ address: config.vault, abi: VAULT_ABI, functionName: "requests", args: [BigInt(id)] });
    const o = await client.readContract({ address: config.shop, abi: SHOP_ABI, functionName: "order", args: [orderId] });
    return { id, orderId: Number(orderId), amountWei: amount, atUnix: Number(at), open: o.amount - o.refunded >= amount };
  });
  return rows.filter((r) => r.open).map(({ open: _open, ...r }) => r);
}

async function uqorBalance(config: AgentConfig, address: string): Promise<string> {
  const res = await fetch(`${config.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) throw new Error(`Could not read the balance of ${address} (HTTP ${res.status}).`);
  return ((await res.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0";
}

export const REFUND_SELECTOR = toFunctionSelector("refund(uint256)");

type LinkEntry = Awaited<ReturnType<typeof fetchAuthenticators>>[number];

export interface LinkState {
  state: "active" | "expired" | "revoked";
  expiryUnix: string;
  permissions: string[];
  /** More than one active entry for the agent key: the owner should revoke and link once. */
  activeEntries: number;
}

/**
 * The agent key's link among everything the float account has stored. A key can appear several times
 * (revoked and re-linked, expired and re-linked), so the answer comes from the live entries first, not
 * from whichever entry comes first.
 */
export function pickLink(entries: readonly LinkEntry[], agentKeyHex: string, nowUnix: number): LinkState | null {
  const mine = entries.filter((e) => e.pubkeyHex.toLowerCase() === agentKeyHex.toLowerCase());
  if (mine.length === 0) return null;
  const active = mine.filter((e) => !e.revoked && Number(e.expiryUnix) > nowUnix);
  const pick = active.length > 0 ? active.reduce((a, b) => (a.expiryUnix >= b.expiryUnix ? a : b)) : mine.reduce((a, b) => (a.createdAtUnix >= b.createdAtUnix ? a : b));
  const state = active.length > 0 ? "active" : pick.revoked ? "revoked" : "expired";
  return { state, expiryUnix: pick.expiryUnix.toString(), permissions: pick.permissions, activeEntries: active.length };
}

/** Whether the rule lets the agent key call this vault's `refund`; a rule for another deployment does not count. */
export function ruleAllowsVault(allowedEvmCalls: readonly string[], vault: string): boolean {
  return allowedEvmCalls.some((c) => c.toLowerCase() === `${vault.toLowerCase()}/${REFUND_SELECTOR}`);
}

const STATUS_TTL_MS = 10_000;
let statusCache: { at: number; value: Promise<Awaited<ReturnType<typeof readStatus>>> } | null = null;

async function readStatus(config: AgentConfig) {
  const agent = await deriveUnifiedAccount(config.agentMnemonic, 0);
  const agentPubHex = Buffer.from(ed25519.getPublicKey(Uint8Array.from(Buffer.from(config.agentKeySeedHex, "hex")))).toString("hex");
  const client = publicClientOf(config);
  let deployment: { ok: true } | { ok: false; problem: string };
  try {
    await assertDeployment(config, { client, agentEvm: agent.evm });
    deployment = { ok: true };
  } catch (err) {
    if (!(err instanceof DeploymentMismatch)) throw err;
    deployment = { ok: false, problem: err.message };
  }
  const [keys, rule, w, agentBalance, floatBalance, reserve, paused, open] = await Promise.all([
    fetchAuthenticators({ rest: config.rest, address: config.refunderNative }),
    readRule(config),
    fetchEvmWindow({ rest: config.rest, address: agent.cosmos }),
    uqorBalance(config, agent.cosmos),
    uqorBalance(config, config.refunderNative),
    client.getBalance({ address: config.vault }),
    readPaused(config),
    readOpenRequests(config),
  ]);
  return {
    agentAccount: agent.evm,
    agentKey: `0x${agentPubHex}`,
    merchant: config.merchant,
    refunder: config.refunder,
    shop: config.shop,
    vault: config.vault,
    deployment,
    paused,
    link: pickLink(keys, agentPubHex, Math.floor(Date.now() / 1000)),
    rule: rule ? { perTxUqor: rule.perTxUqor.toString(), dailyUqor: rule.dailyUqor.toString(), allowedEvmCalls: rule.allowedEvmCalls, allowsThisVault: ruleAllowsVault(rule.allowedEvmCalls, config.vault) } : null,
    window: w.found
      ? { live: w.live, remainingBlocks: String(w.remainingBlocks), remainingTxs: String(w.remainingTxs), remainingValueUqor: String(w.remainingValue), allowedTargets: w.allowedTargets, coversThisVault: w.allowedTargets.some((t) => t.toLowerCase() === config.vault.toLowerCase()) }
      : null,
    agentBalanceUqor: agentBalance,
    floatBalanceUqor: floatBalance,
    reserveWei: reserve.toString(),
    openRequests: open.map((r) => ({ id: r.id, orderId: r.orderId, amountWei: r.amountWei.toString(), atUnix: r.atUnix })),
  };
}

/**
 * What the dashboard shows about the agent: its link, rule, window, balances, the reserve and open
 * requests. Amounts are strings. One read is shared by every caller for a few seconds, so the public
 * route cannot be used to flood the chain's endpoints; a failed read is not cached.
 */
export function agentStatus(config: AgentConfig) {
  const now = Date.now();
  if (statusCache && now - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  const value = readStatus(config);
  statusCache = { at: now, value };
  value.catch(() => {
    if (statusCache?.value === value) statusCache = null;
  });
  return value;
}

/** Forgets the cached status (tests). */
export function resetStatusCache(): void {
  statusCache = null;
}
