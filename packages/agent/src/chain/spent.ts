const EXECUTE_EVM = "/qorechain.abstractaccount.v1.MsgExecuteEVM";
const PAGE = 100;
const MAX_PAGES = 20;

export interface SpentInput {
  rest: string;
  /** The agent account's `qor1…` address, which relays every refund. */
  agentCosmos: string;
  /** The vault's 0x address; executions to any other contract do not count. */
  vault: string;
  nowMs: number;
  fetch?: typeof fetch;
}

interface TxResponse {
  timestamp: string;
  code: number;
  events?: Array<{ type: string }>;
  tx?: { body?: { messages?: Array<Record<string, unknown>> } };
}

/** 00:00 UTC of the day `nowMs` falls in, as milliseconds. */
export function startOfUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * What the agent account's successful executions to this vault moved since 00:00 UTC, in uqor, read from
 * the chain's transaction index page by page until the pages are older than today. The chain's own cap
 * stays the authority; this only avoids sending refunds the chain would refuse (each costs a fee). It
 * throws when it cannot read the whole day, so a refund is never sent on a guess.
 */
export async function spentTodayUqor(input: SpentInput): Promise<bigint> {
  const f = input.fetch ?? fetch;
  const midnight = startOfUtcDay(input.nowMs);
  const query = encodeURIComponent(`message.action='${EXECUTE_EVM}' AND message.sender='${input.agentCosmos}'`);
  const vault = input.vault.toLowerCase();
  let spentWei = 0n;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await f(`${input.rest.replace(/\/+$/, "")}/cosmos/tx/v1beta1/txs?query=${query}&order_by=ORDER_BY_DESC&limit=${PAGE}&page=${page}`);
    if (!res.ok) throw new Error(`The chain's transaction index answered HTTP ${res.status}.`);
    const body = (await res.json()) as { tx_responses?: TxResponse[] };
    const txs = body.tx_responses;
    if (!Array.isArray(txs)) throw new Error("The chain's transaction index answered in an unexpected shape.");
    for (const t of txs) {
      if (Date.parse(t.timestamp) < midnight) return spentWei / 1_000_000_000_000n;
      const msg = t.tx?.body?.messages?.[0] ?? {};
      const failed = t.code !== 0 || (t.events ?? []).some((e) => e.type === "abstractaccount_execution_failed");
      if (!failed && String(msg.to ?? "").toLowerCase() === vault) spentWei += BigInt(String(msg.value ?? "0") || "0");
    }
    if (txs.length < PAGE) return spentWei / 1_000_000_000_000n;
  }
  throw new Error("Too many executions today to read them all.");
}
