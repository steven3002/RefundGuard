import { describe, expect, it, vi } from "vitest";

import { assertDeployment, resetDeploymentChecks } from "../src/chain/deployment.js";
import { MAX_REQUESTS_LISTED, pickLink, readOpenRequests, ruleAllowsVault } from "../src/chain/orders.js";
import { spentTodayUqor } from "../src/chain/spent.js";
import { messageNamesOrder } from "../src/checks/refundChecks.js";
import { loadConfig } from "../src/config.js";
import { SlidingLimiter, resetLimits, routeAllowedFor, serialized } from "../src/limits.js";
import { describeError } from "../src/logging.js";
import { SessionError, SessionUnavailable, assertSignedShape, checkSession } from "../src/session.js";

const VAULT = "0x807165abbEE7fcE9689a238A60f78aC237607488";
const SHOP = "0x4d0b3B6f3f3950F569f8c1b37b0B72bFE8389f65";
const MERCHANT = "0x827C3C150d6E8E6e5D4F8D6E1ce452e213055a11";
const REFUNDER = "0xE923009515E770B46D7af2380C4F9188C88Ea30A";
const AGENT = "0x15F026765957091E68FB8B99F29e8318c8dB7E4A";
const config = loadConfig({
  AGENT_KEY_SEED: "11".repeat(32),
  AGENT_MNEMONIC: "word ".repeat(24).trim(),
  SHOP_ADDRESS: SHOP,
  VAULT_ADDRESS: VAULT,
  MERCHANT_ADDRESS: MERCHANT,
  REFUNDER_ADDRESS: REFUNDER,
  AI_ENDPOINT: "https://ai.example",
  AI_KEY: "secret-key-value",
});

describe("hourly allowances", () => {
  it("let a key use its share and no more, then again once the window has passed", () => {
    const l = new SlidingLimiter(3, 1_000);
    expect([1, 2, 3, 4].map((i) => l.take("a", i))).toEqual([true, true, true, false]);
    expect(l.take("b", 5)).toBe(true);
    expect(l.take("a", 1_002)).toBe(true);
  });

  it("run queued chain work one at a time, in order, and carry on after a failure", async () => {
    const seen: string[] = [];
    const slow = (name: string, ms: number, fail = false) => () => new Promise<string>((resolve, reject) => setTimeout(() => { seen.push(name); fail ? reject(new Error(name)) : resolve(name); }, ms));
    const results = await Promise.allSettled([serialized(slow("a", 30)), serialized(slow("b", 1, true)), serialized(slow("c", 1))]);
    expect(seen).toEqual(["a", "b", "c"]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });
});

describe("naming the order", () => {
  it("matches whole numbers only", () => {
    expect(messageNamesOrder("refund order 12", 12)).toBe(true);
    expect(messageNamesOrder("refund order #3, thanks", 3)).toBe(true);
    expect(messageNamesOrder("refund order 12", 1)).toBe(false);
    expect(messageNamesOrder("refund order 123", 12)).toBe(false);
    expect(messageNamesOrder("my notebook", 1)).toBe(false);
    expect(messageNamesOrder("order 99999999999999999999", 1)).toBe(false);
  });
});

const tx = (iso: string, to: string, valueUqor: number, opts: { code?: number; failedEvent?: boolean } = {}) => ({
  timestamp: iso,
  code: opts.code ?? 0,
  events: opts.failedEvent ? [{ type: "abstractaccount_execution_failed" }] : [],
  tx: { body: { messages: [{ to, value: String(BigInt(valueUqor) * 10n ** 12n) }] } },
});
const NOW = Date.parse("2026-12-01T15:00:00Z");
const page = (txs: unknown[]) => ({ ok: true, status: 200, json: async () => ({ tx_responses: txs }) });

describe("what was refunded today", () => {
  it("adds only successful executions to this vault since 00:00 UTC, across pages", async () => {
    const today = Array.from({ length: 100 }, () => tx("2026-12-01T10:00:00Z", VAULT, 1));
    const second = [
      tx("2026-12-01T09:00:00Z", VAULT, 5),
      tx("2026-12-01T08:00:00Z", VAULT.toLowerCase(), 2),
      tx("2026-12-01T07:00:00Z", "0x000000000000000000000000000000000000dEaD", 9),
      tx("2026-12-01T06:00:00Z", VAULT, 9, { failedEvent: true }),
      tx("2026-12-01T05:00:00Z", VAULT, 9, { code: 11 }),
      tx("2026-11-30T23:59:00Z", VAULT, 9),
      tx("2026-11-30T20:00:00Z", VAULT, 9),
    ];
    const pages = [page(today), page(second)];
    const f = vi.fn(async () => pages.shift()!) as unknown as typeof fetch;
    expect(await spentTodayUqor({ rest: "https://r", agentCosmos: "qor1agent", vault: VAULT, nowMs: NOW, fetch: f })).toBe(107n);
    expect(f).toHaveBeenCalledTimes(2);
    expect(String(vi.mocked(f).mock.calls[0][0])).toContain("page=1");
    expect(String(vi.mocked(f).mock.calls[1][0])).toContain("page=2");
  });

  it("fails rather than guess when the index cannot be read in full", async () => {
    await expect(spentTodayUqor({ rest: "https://r", agentCosmos: "q", vault: VAULT, nowMs: NOW, fetch: (async () => ({ ok: false, status: 429, json: async () => ({}) })) as unknown as typeof fetch })).rejects.toThrow(/429/);
    await expect(spentTodayUqor({ rest: "https://r", agentCosmos: "q", vault: VAULT, nowMs: NOW, fetch: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch })).rejects.toThrow(/unexpected shape/);
    const full = () => page(Array.from({ length: 100 }, () => tx("2026-12-01T10:00:00Z", VAULT, 1)));
    await expect(spentTodayUqor({ rest: "https://r", agentCosmos: "q", vault: VAULT, nowMs: NOW, fetch: (async () => full()) as unknown as typeof fetch })).rejects.toThrow(/Too many/);
  });
});

function fakeChain(over: Partial<Record<string, string>> = {}) {
  const v: Record<string, string> = { merchant: MERCHANT, refunder: REFUNDER, agentAccount: AGENT, shop: SHOP, cosmosChainId: "qorechain-diana", ...over };
  const shopVault = over.shopVault ?? VAULT;
  return { readContract: vi.fn(async (a: { address: string; functionName: string }) => (a.functionName === "vault" ? shopVault : v[a.functionName])) } as never;
}

describe("the deployment check", () => {
  it("passes when every setting matches the vault, and is remembered", async () => {
    resetDeploymentChecks();
    const client = fakeChain();
    await assertDeployment(config, { client, agentEvm: AGENT });
    await assertDeployment(config, { client, agentEvm: AGENT });
    expect(vi.mocked((client as { readContract: ReturnType<typeof vi.fn> }).readContract)).toHaveBeenCalledTimes(6);
  });

  it("names the setting that differs", async () => {
    const other = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    for (const [over, setting] of [
      [{ merchant: other }, "MERCHANT_ADDRESS"],
      [{ refunder: other }, "REFUNDER_ADDRESS"],
      [{ agentAccount: other }, "AGENT_MNEMONIC"],
      [{ shop: other }, "SHOP_ADDRESS"],
      [{ shopVault: other }, "refund vault"],
      [{ cosmosChainId: "qorechain-vladi" }, "CHAIN_ID"],
    ] as const) {
      resetDeploymentChecks();
      await expect(assertDeployment(config, { client: fakeChain(over), agentEvm: AGENT }), setting).rejects.toThrow(new RegExp(setting));
    }
  });

  it("does not pass when the chain cannot be read", async () => {
    resetDeploymentChecks();
    await expect(assertDeployment(config, { client: { readContract: async () => { throw new Error("rpc down"); } } as never, agentEvm: AGENT })).rejects.toThrow("rpc down");
  });
});

const entry = (pubkeyHex: string, o: { revoked?: boolean; expiryUnix: number; createdAtUnix: number }) => ({ scheme: "ed25519", pubkeyHex, permissions: ["evm"], expiryUnix: BigInt(o.expiryUnix), label: "", createdAtUnix: BigInt(o.createdAtUnix), revoked: o.revoked ?? false, hasSpendRule: false });
const KEY = "b052bcb40632472ab44f37ee05f7b0ec60576883ab45fef4fd8bca73d4af7f25";

describe("the agent key's link", () => {
  const now = 1_800_000_000;
  it("is the live entry even when an older revoked or expired one comes first", () => {
    const entries = [entry(KEY, { revoked: true, expiryUnix: now + 100, createdAtUnix: 1 }), entry(KEY, { expiryUnix: now - 5, createdAtUnix: 2 }), entry(KEY, { expiryUnix: now + 999, createdAtUnix: 3 }), entry("aa".repeat(32), { revoked: true, expiryUnix: now + 1, createdAtUnix: 4 })];
    expect(pickLink(entries, KEY, now)).toMatchObject({ state: "active", expiryUnix: String(now + 999), activeEntries: 1 });
  });

  it("warns when two entries are live, and reports the newest end state otherwise", () => {
    expect(pickLink([entry(KEY, { expiryUnix: now + 5, createdAtUnix: 1 }), entry(KEY, { expiryUnix: now + 9, createdAtUnix: 2 })], KEY, now)?.activeEntries).toBe(2);
    expect(pickLink([entry(KEY, { revoked: true, expiryUnix: now + 5, createdAtUnix: 2 }), entry(KEY, { expiryUnix: now - 5, createdAtUnix: 1 })], KEY, now)?.state).toBe("revoked");
    expect(pickLink([entry(KEY, { expiryUnix: now - 5, createdAtUnix: 1 })], KEY, now)?.state).toBe("expired");
    expect(pickLink([], KEY, now)).toBeNull();
  });

  it("counts only a rule that names this vault's refund", () => {
    expect(ruleAllowsVault([`${VAULT.toLowerCase()}/0x278ecde1`], VAULT)).toBe(true);
    expect(ruleAllowsVault(["0x210acd2745980c1adb98be3aaa38a08ab29941ac/0x278ecde1"], VAULT)).toBe(false);
    expect(ruleAllowsVault([`${VAULT.toLowerCase()}/0x00000000`], VAULT)).toBe(false);
  });
});

function requestsClient(count: number, openIds: number[]) {
  return {
    readContract: vi.fn(async (a: { functionName: string; args?: readonly unknown[] }) => {
      if (a.functionName === "requestCount") return BigInt(count);
      if (a.functionName === "requests") return [a.args![0], 8n * 10n ** 18n, "0x00", 1_800_000_000n];
      const id = Number(a.args![0]);
      return { amount: 8n * 10n ** 18n, refunded: openIds.includes(id) ? 0n : 8n * 10n ** 18n };
    }),
  } as never;
}

describe("the list of approval requests", () => {
  it("shows an old open request however many newer ones there are", async () => {
    const open = await readOpenRequests(config, requestsClient(300, [1, 250]));
    expect(open.map((r) => r.id).sort((a, b) => a - b)).toEqual([1, 250]);
  });

  it("refuses to give a partial list", async () => {
    await expect(readOpenRequests(config, requestsClient(MAX_REQUESTS_LISTED + 1, []))).rejects.toThrow(/more than can be listed/);
  });
});

describe("sessions that cannot be trusted or checked", () => {
  const sig = { signatureType: "ml-dsa-87-hybrid", classical: { keyType: "eth_secp256k1", publicKey: "", signature: "" } } as never;
  const text = `refundguard-v1|session|9800|${VAULT.toLowerCase()}|${MERCHANT.toLowerCase()}|42|2000000000`;

  it("are refused when oversized", () => {
    expect(() => assertSignedShape({ text: "x".repeat(401), signature: sig })).toThrow(SessionError);
    expect(() => assertSignedShape({ text, signature: { pad: "x".repeat(13_000) } })).toThrow(SessionError);
    expect(() => assertSignedShape({ text, signature: sig })).not.toThrow();
  });

  it("are told apart: an unreachable chain is not the customer's fault", async () => {
    const unreachable = Object.assign(new Error("request failed"), { code: "NETWORK_UNAVAILABLE" });
    await expect(checkSession(config, { text, signature: sig }, { nowUnix: 1_900_000_000, verify: async () => { throw unreachable; } })).rejects.toBeInstanceOf(SessionUnavailable);
    await expect(checkSession(config, { text, signature: sig }, { nowUnix: 1_900_000_000, verify: async () => { throw new Error("the classical signature does not verify"); } })).rejects.toBeInstanceOf(SessionError);
  });
});

describe("what reaches the logs", () => {
  it("never includes a URL, a key-sized hex string or a long word run from the error", () => {
    const seed = "ab".repeat(32);
    const err = new Error(`HTTP request failed. URL: https://rpc.example/v1/SECRETKEY123 Request body: {"method":"eth_call"} seed ${seed} 0x${seed} ${"word ".repeat(30)}`);
    const out = describeError(err);
    expect(out).not.toMatch(/SECRETKEY123|rpc\.example|https?:/);
    expect(out).not.toContain(seed);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.startsWith("Error: HTTP request failed")).toBe(true);
    expect(describeError("not an error")).toBe("unknown");
    expect(describeError(new Error("long ".repeat(500))).length).toBe(300);
  });
});

describe("the routes' allowance", () => {
  it("is per source, so one caller cannot use up another's, with a ceiling for everyone together", () => {
    resetLimits();
    const first = Array.from({ length: 31 }, () => routeAllowedFor("1.1.1.1"));
    expect(first.filter(Boolean)).toHaveLength(30);
    expect(routeAllowedFor("2.2.2.2")).toBe(true);
    resetLimits();
    let allowed = 0;
    for (let i = 0; i < 700; i++) if (routeAllowedFor(`10.0.${Math.floor(i / 200)}.${i % 200}`)) allowed++;
    expect(allowed).toBe(600);
  });
});
