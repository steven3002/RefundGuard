import { deriveUnifiedAccount, fetchAuthenticators, fetchEvmWindow, fetchSpendingRules } from "@qorechain/sdk";
import { ed25519 } from "@noble/curves/ed25519.js";
import { createPublicClient, defineChain, http, parseAbi, type Chain, type PublicClient } from "viem";

import type { OrderState } from "../checks/refundChecks.js";
import type { AgentConfig, Hex20 } from "../config.js";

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

/** 1 uqor = 10^12 wei. */
export const WEI_PER_UQOR = 1_000_000_000_000n;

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

/** The customer's orders, read from the Shop (its `ordersOf` lists only orders they paid). */
export async function readOrders(config: AgentConfig, customer: Hex20): Promise<OrderState[]> {
  const ids = await publicClientOf(config).readContract({ address: config.shop, abi: SHOP_ABI, functionName: "ordersOf", args: [customer] });
  const orders = await Promise.all(ids.map((id) => readOrder(config, id)));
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

/** Approval requests whose order still has at least the requested amount left to refund. */
export async function readOpenRequests(config: AgentConfig, limit = 50): Promise<OpenRequest[]> {
  const client = publicClientOf(config);
  const count = Number(await client.readContract({ address: config.vault, abi: VAULT_ABI, functionName: "requestCount" }));
  const ids = Array.from({ length: Math.min(count, limit) }, (_, i) => count - i);
  const rows = await Promise.all(
    ids.map(async (id) => {
      const [orderId, amount, , at] = await client.readContract({ address: config.vault, abi: VAULT_ABI, functionName: "requests", args: [BigInt(id)] });
      const order = await readOrder(config, orderId);
      return { id, orderId: Number(orderId), amountWei: amount, atUnix: Number(at), open: order.amountWei - order.refundedWei >= amount };
    }),
  );
  return rows.filter((r) => r.open).map(({ open: _open, ...r }) => r);
}

async function uqorBalance(config: AgentConfig, address: string): Promise<string> {
  const res = await fetch(`${config.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) return "0";
  return ((await res.json()) as { balance?: { amount?: string } }).balance?.amount ?? "0";
}

/** What the dashboard shows about the agent: its link, rule, window, balance, the reserve and open requests. Amounts as strings. */
export async function agentStatus(config: AgentConfig) {
  const agentPubHex = Buffer.from(ed25519.getPublicKey(Uint8Array.from(Buffer.from(config.agentKeySeedHex, "hex")))).toString("hex");
  const agent = await deriveUnifiedAccount(config.agentMnemonic, 0);
  const client = publicClientOf(config);
  const [keys, rule, w, balance, reserve, paused, open] = await Promise.all([
    fetchAuthenticators({ rest: config.rest, address: config.refunderNative }),
    readRule(config),
    fetchEvmWindow({ rest: config.rest, address: agent.cosmos }),
    uqorBalance(config, agent.cosmos),
    client.getBalance({ address: config.vault }),
    readPaused(config),
    readOpenRequests(config),
  ]);
  const link = keys.find((k) => k.pubkeyHex.toLowerCase() === agentPubHex);
  return {
    agentAccount: agent.evm,
    agentKey: `0x${agentPubHex}`,
    merchant: config.merchant,
    refunder: config.refunder,
    shop: config.shop,
    vault: config.vault,
    paused,
    link: link ? { expiryUnix: link.expiryUnix.toString(), revoked: link.revoked, permissions: link.permissions } : null,
    rule: rule ? { perTxUqor: rule.perTxUqor.toString(), dailyUqor: rule.dailyUqor.toString(), allowedEvmCalls: rule.allowedEvmCalls } : null,
    window: w.found
      ? { live: w.live, remainingBlocks: String(w.remainingBlocks), remainingTxs: String(w.remainingTxs), remainingValueUqor: String(w.remainingValue), allowedTargets: w.allowedTargets }
      : null,
    agentBalanceUqor: balance,
    reserveWei: reserve.toString(),
    openRequests: open.map((r) => ({ id: r.id, orderId: r.orderId, amountWei: r.amountWei.toString(), atUnix: r.atUnix })),
  };
}
