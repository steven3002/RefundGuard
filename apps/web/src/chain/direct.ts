import { useQuery } from "@tanstack/react-query";
import { nativeAddress } from "bowline";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { REFUNDER_ADDRESS, SHOP_ADDRESS, VAULT_ADDRESS, shopAbi, vaultAbi } from "./generated/contracts.js";
import { REST } from "./rest.js";

/**
 * The meter's facts read straight from the chain, for when `/api/status` can't be reached: the agent's
 * rule from QoreChain REST (it answers browsers, `Access-Control-Allow-Origin: *`), and the pause, the
 * reserve and the open requests from the vault and the shop. The agent's link needs the agent key, which
 * only the server knows, so it isn't read here.
 */
export interface ChainFacts {
  rule: { perTxUqor: string; dailyUqor: string } | null;
  paused: boolean;
  reserveWei: string;
  openRequests: Array<{ id: number; orderId: number; amountWei: string; atUnix: number }>;
}

/** Same reading as the agent's `readRule`: the enabled rule named "agent", else the first enabled one. */
export function pickRule(body: unknown): ChainFacts["rule"] {
  const rules = (body as { rules?: Array<{ id?: string; enabled?: boolean; per_tx_limit?: string; daily_limit?: string }> })?.rules;
  if (!Array.isArray(rules)) throw new Error("The chain's REST answered in an unexpected shape.");
  const r = rules.find((x) => x.enabled && x.id === "agent") ?? rules.find((x) => x.enabled);
  return r && r.per_tx_limit && r.daily_limit ? { perTxUqor: String(BigInt(r.per_tx_limit)), dailyUqor: String(BigInt(r.daily_limit)) } : null;
}

const MAX_REQUESTS = 200;

export async function fetchChainFacts(client: Pick<PublicClient, "readContract" | "getBalance">, f: typeof fetch = fetch): Promise<ChainFacts> {
  const res = await f(`${REST}/qorechain/abstractaccount/v1/accounts/${nativeAddress(REFUNDER_ADDRESS)}/spending_rules`);
  if (!res.ok) throw new Error(`The chain's REST answered HTTP ${res.status}.`);
  const rule = pickRule(await res.json());
  const [paused, reserve, count] = await Promise.all([
    client.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: "paused" }),
    client.getBalance({ address: VAULT_ADDRESS }),
    client.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: "requestCount" }),
  ]);
  const n = Number(count);
  if (n > MAX_REQUESTS) throw new Error("Too many approval requests to list from the browser.");
  const openRequests: ChainFacts["openRequests"] = [];
  for (let id = n; id >= 1; id--) {
    const [orderId, amount, , at] = (await client.readContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: "requests", args: [BigInt(id)] })) as readonly [bigint, bigint, string, bigint];
    const o = (await client.readContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order", args: [orderId] })) as { amount: bigint; refunded: bigint };
    if (o.amount - o.refunded >= amount) openRequests.push({ id, orderId: Number(orderId), amountWei: amount.toString(), atUnix: Number(at) });
  }
  return { rule, paused: paused as boolean, reserveWei: (reserve as bigint).toString(), openRequests };
}

/** Read only while the API's status can't be. */
export function useChainFacts(enabled: boolean) {
  const client = usePublicClient();
  return useQuery({ queryKey: ["chain-facts", VAULT_ADDRESS], queryFn: () => fetchChainFacts(client!), enabled: enabled && !!client, refetchInterval: 20_000, retry: 1 });
}
