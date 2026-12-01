import { describe, expect, it, vi } from "vitest";

import { SPAN, createVaultEventScanner } from "../src/chain/events.js";
import { MAX_EXECUTION_PAGES, fetchAgentExecutions, orderIdFromData, refundedTodayUqor } from "../src/chain/rest.js";

const VAULT = "0x807165abbEE7fcE9689a238A60f78aC237607488";
const OLD_VAULT = "0x210acD2745980c1Adb98Be3AaA38A08Ab29941AC";
const AGENT = "0x15F026765957091E68FB8B99F29e8318c8dB7E4A";

const dataFor = (orderId: number, selector = "278ecde1") => {
  const bytes = new Uint8Array(36);
  bytes.set(selector.match(/../g)!.map((h) => parseInt(h, 16)), 0);
  bytes[35] = orderId;
  return btoa(String.fromCharCode(...bytes));
};
const tx = (hash: string, to: string, valueUqor: number, o: { time?: string; code?: number; failed?: boolean; orderId?: number } = {}) => ({
  txhash: hash,
  timestamp: o.time ?? "2026-12-01T10:00:00Z",
  code: o.code ?? 0,
  events: o.failed ? [{ type: "abstractaccount_execution_failed", attributes: [{ key: "reason", value: "per-tx limit exceeded" }] }] : [],
  tx: { body: { messages: [{ to, value: String(BigInt(valueUqor) * 10n ** 12n), data: dataFor(o.orderId ?? 1) }] } },
});
const pageOf = (txs: unknown[]) => ({ ok: true, status: 200, json: async () => ({ tx_responses: txs }) });
const fetchOf = (pages: Array<ReturnType<typeof pageOf>>) => vi.fn(async () => pages.shift() ?? pageOf([])) as unknown as typeof fetch;

describe("the agent's executions", () => {
  it("count only this vault's: an earlier deployment's refunds and plain transfers are not today's refunds here", async () => {
    const f = fetchOf([pageOf([tx("A", VAULT, 2), tx("B", OLD_VAULT, 2), tx("C", "0x000000000000000000000000000000000000dEaD", 4), tx("D", VAULT.toLowerCase(), 1)])]);
    const { items, complete } = await fetchAgentExecutions(AGENT, VAULT, { fetch: f });
    expect(items.map((x) => x.hash)).toEqual(["A", "D"]);
    expect(complete).toBe(true);
    expect(refundedTodayUqor(items, Date.parse("2026-12-01T20:00:00Z"))).toBe(3n);
  });

  it("add up only today's successful refunds, not yesterday's or the chain's refusals", async () => {
    const { items } = await fetchAgentExecutions(AGENT, VAULT, {
      fetch: fetchOf([pageOf([tx("T1", VAULT, 2, { time: "2026-12-01T00:00:05Z" }), tx("T2", VAULT, 3, { failed: true, time: "2026-12-01T09:00:00Z" }), tx("Y1", VAULT, 4, { time: "2026-11-30T23:59:55Z" })])]),
    });
    expect(refundedTodayUqor(items, Date.parse("2026-12-01T20:00:00Z"))).toBe(2n);
  });

  it("read every page, so a busy day does not push earlier refunds out of the total", async () => {
    const full = Array.from({ length: 100 }, (_, i) => tx(`P1-${i}`, VAULT, 1));
    const second = Array.from({ length: 30 }, (_, i) => tx(`P2-${i}`, VAULT, 1));
    const { items, complete } = await fetchAgentExecutions(AGENT, VAULT, { fetch: fetchOf([pageOf(full), pageOf(second)]) });
    expect(items).toHaveLength(130);
    expect(complete).toBe(true);
    expect(refundedTodayUqor(items, Date.parse("2026-12-01T20:00:00Z"))).toBe(130n);
  });

  it("say so when they could not all be read", async () => {
    const full = () => pageOf(Array.from({ length: 100 }, (_, i) => tx(`X${i}`, VAULT, 1)));
    const { complete } = await fetchAgentExecutions(AGENT, VAULT, { fetch: (async () => full()) as unknown as typeof fetch, maxPages: 3 });
    expect(complete).toBe(false);
    expect(MAX_EXECUTION_PAGES).toBeGreaterThan(3);
  });

  it("fail instead of showing nothing when the index cannot be read", async () => {
    await expect(fetchAgentExecutions(AGENT, VAULT, { fetch: (async () => ({ ok: false, status: 429, json: async () => ({}) })) as unknown as typeof fetch })).rejects.toThrow(/429/);
    await expect(fetchAgentExecutions(AGENT, VAULT, { fetch: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch })).rejects.toThrow(/unexpected shape/);
  });

  it("keep refused executions with the chain's reason, and read the order from refund calls only", async () => {
    const { items } = await fetchAgentExecutions(AGENT, VAULT, { fetch: fetchOf([pageOf([tx("F", VAULT, 6, { failed: true, orderId: 2 })])]) });
    expect(items[0]).toMatchObject({ success: false, reason: "per-tx limit exceeded", orderId: 2 });
    expect(orderIdFromData(dataFor(7))).toBe(7);
    expect(orderIdFromData(dataFor(7, "deadbeef"))).toBeNull();
    expect(orderIdFromData("")).toBeNull();
    expect(orderIdFromData("%%%not base64")).toBeNull();
  });
});

describe("the vault's events", () => {
  function chain(latestRef: { n: bigint }, events: Record<string, unknown[]> = {}) {
    const spans: Array<[bigint, bigint]> = [];
    return {
      spans,
      client: {
        getBlockNumber: vi.fn(async () => latestRef.n),
        getContractEvents: vi.fn(async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
          spans.push([fromBlock, toBlock]);
          return (events[String(fromBlock)] ?? []) as never[];
        }),
      } as never,
    };
  }
  const decision = (orderId: bigint, hash: string) => ({ eventName: "Decision", args: { orderId, code: 5, decisionHash: "0x" }, transactionHash: hash });

  it("are read in spans the RPC accepts, from the deploy block, and only the new blocks next time", async () => {
    const latest = { n: 125_000n };
    const { client, spans } = chain(latest, { "100000": [decision(1n, "0xa")] });
    const scanner = createVaultEventScanner(client, VAULT, [], 100_000n);
    const first = await scanner.scan();
    expect(spans.every(([a, b]) => b - a + 1n <= SPAN)).toBe(true);
    expect(spans[0][0]).toBe(100_000n);
    expect(spans.at(-1)![1]).toBe(125_000n);
    expect(first.decisions.map((d) => d.hash)).toEqual(["0xa"]);
    spans.length = 0;
    latest.n = 125_050n;
    await scanner.scan();
    expect(spans).toEqual([[125_001n, 125_050n]]);
  });

  it("do not lose what an earlier scan found when a later scan fails", async () => {
    const latest = { n: 110_000n };
    const { client } = chain(latest, { "100000": [decision(1n, "0xa")] });
    const scanner = createVaultEventScanner(client, VAULT, [], 100_000n);
    await scanner.scan();
    latest.n = 140_000n;
    vi.mocked((client as { getContractEvents: ReturnType<typeof vi.fn> }).getContractEvents).mockRejectedValueOnce(new Error("429"));
    await expect(scanner.scan()).rejects.toThrow("429");
    latest.n = 140_000n;
    const after = await scanner.scan();
    expect(after.decisions.map((d) => d.hash)).toEqual(["0xa"]);
  });
});
