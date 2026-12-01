import { describe, expect, it } from "vitest";

import { age, duration, qorFromUqor, qorFromWei, shortHash, untilUtcMidnight, utcDateTime, utcTime } from "../src/ui/format.js";
import { pageSigns, pickShellNotice, shellNoticeText, type ShellFacts } from "../src/ui/pageNotice.js";

const base: ShellFacts = { online: true, connected: false, chainId: undefined, expectedChainId: 9800, deployed: true, qorexPresent: true, pageSigns: false };

describe("the page frame shows one notice at a time, most important first", () => {
  it("shows nothing when nothing blocks the page", () => {
    expect(pickShellNotice(base)).toBeNull();
  });
  it("puts being offline before everything else", () => {
    expect(pickShellNotice({ ...base, online: false, connected: true, chainId: 1, deployed: false, qorexPresent: false, pageSigns: true })).toBe("offline");
  });
  it("then a wrong network, then contracts not deployed", () => {
    expect(pickShellNotice({ ...base, connected: true, chainId: 1, deployed: false })).toBe("wrong-network");
    expect(pickShellNotice({ ...base, connected: true, chainId: 9800, deployed: false })).toBe("not-deployed");
  });
  it("mentions a missing QoreX only on pages that ask for a signature", () => {
    expect(pickShellNotice({ ...base, qorexPresent: false })).toBeNull();
    expect(pickShellNotice({ ...base, qorexPresent: false, pageSigns: true })).toBe("no-qorex");
    expect(pageSigns("/chat")).toBe(true);
    expect(pageSigns("/owner/approvals")).toBe(true);
    expect(pageSigns("/owner")).toBe(true);
    expect(pageSigns("/")).toBe(false);
    expect(pageSigns("/owner/activity")).toBe(false);
  });
  it("keeps the existing sentences", () => {
    expect(shellNoticeText("wrong-network", 9800)).toBe("Switch QoreX to QoreChain testnet (chain 9800).");
    expect(shellNoticeText("no-qorex", 9800)).toBe("QoreX was not found. Install QoreX to sign sessions and approvals.");
  });
});

describe("amounts and times are shown one way everywhere", () => {
  it("formats QOR with at most two decimals and never shows a non-zero amount as 0", () => {
    expect(qorFromUqor(2_000_000n)).toBe("2 QOR");
    expect(qorFromUqor("250000")).toBe("0.25 QOR");
    expect(qorFromUqor(20_000_000_000n)).toBe("20,000 QOR");
    expect(qorFromUqor(1n)).toBe("less than 0.01 QOR");
    expect(qorFromUqor(0n)).toBe("0 QOR");
    expect(qorFromWei(8n * 10n ** 18n)).toBe("8 QOR");
  });
  it("says UTC on every time and counts down to the daily reset", () => {
    const t = Date.parse("2026-12-01T17:48:00Z");
    expect(utcTime(t)).toBe("17:48 UTC");
    expect(utcDateTime(t)).toBe("1 Dec 17:48 UTC");
    expect(untilUtcMidnight(t)).toBe("6 h 12 min");
    expect(duration(30_000)).toBe("under a minute");
    expect(age(4_000)).toBe("4 s ago");
    expect(shortHash("0x1a2b3c4d5e6f7a8b9f0e")).toBe("0x1a2b…9f0e");
  });
});
