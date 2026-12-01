import type { Abi, PublicClient } from "viem";

/** The RPC refuses `eth_getLogs` spans above 10,000 blocks. */
export const SPAN = 10_000n;

export interface VaultEvents {
  decisions: Array<{ orderId: bigint; code: number; hash: string }>;
  approved: Array<{ orderId: bigint; amount: bigint; hash: string }>;
}

/**
 * Reads the vault's `Decision` and approved `Refunded` events from the deploy block on, in spans the RPC
 * accepts, and only the new blocks on each later call. A scan that fails part-way throws and keeps what
 * the last complete scan found, so a failure is never shown as "no events".
 */
export function createVaultEventScanner(client: Pick<PublicClient, "getBlockNumber" | "getContractEvents">, address: `0x${string}`, abi: Abi, deployBlock: bigint) {
  let nextFrom = deployBlock;
  const decisions: VaultEvents["decisions"] = [];
  const approved: VaultEvents["approved"] = [];
  return {
    async scan(): Promise<VaultEvents> {
      const latest = await client.getBlockNumber();
      const newDecisions: VaultEvents["decisions"] = [];
      const newApproved: VaultEvents["approved"] = [];
      for (let from = nextFrom; from <= latest; from += SPAN) {
        const to = from + SPAN - 1n > latest ? latest : from + SPAN - 1n;
        for (const l of await client.getContractEvents({ address, abi, fromBlock: from, toBlock: to })) {
          const args = (l as { args: Record<string, unknown> }).args;
          const eventName = (l as { eventName?: string }).eventName;
          if (eventName === "Decision") newDecisions.push({ orderId: args.orderId as bigint, code: Number(args.code), hash: l.transactionHash as string });
          if (eventName === "Refunded" && args.approved) newApproved.push({ orderId: args.orderId as bigint, amount: args.amount as bigint, hash: l.transactionHash as string });
        }
      }
      decisions.push(...newDecisions);
      approved.push(...newApproved);
      if (latest + 1n > nextFrom) nextFrom = latest + 1n;
      return { decisions: [...decisions].reverse(), approved: [...approved].reverse() };
    },
  };
}
