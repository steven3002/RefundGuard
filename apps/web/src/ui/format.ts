/** One way to show amounts, times and hashes everywhere in the app. */

export const WEI_PER_UQOR = 1_000_000_000_000n;
const UQOR_PER_QOR = 1_000_000n;

/** "2 QOR", "0.25 QOR"; at most two decimals, and never rounds a non-zero amount down to "0". */
export function qorFromUqor(uqor: bigint | string): string {
  const v = typeof uqor === "string" ? BigInt(uqor) : uqor;
  const neg = v < 0n;
  const abs = neg ? -v : v;
  if (abs > 0n && abs < 10_000n) return `${neg ? "-" : ""}less than 0.01 QOR`;
  const hundredths = (abs + 5_000n) / 10_000n;
  const whole = hundredths / 100n;
  const frac = (hundredths % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en")}${frac ? `.${frac}` : ""} QOR`;
}

export function qorFromWei(wei: bigint | string): string {
  const v = typeof wei === "string" ? BigInt(wei) : wei;
  return qorFromUqor(v / WEI_PER_UQOR);
}

/** The number alone, for figures shown next to a "QOR" label. */
export function qorNumber(uqor: bigint): string {
  return qorFromUqor(uqor).replace(/ QOR$/, "");
}

export const uqorToQorFloat = (uqor: bigint) => Number(uqor) / Number(UQOR_PER_QOR);

/** "14:02 UTC". */
export function utcTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

/** "1 Dec 14:02 UTC". */
export function utcDateTime(ms: number): string {
  const d = new Date(ms);
  const month = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  return `${d.getUTCDate()} ${month} ${utcTime(ms)}`;
}

/** "31 Dec 2026". */
export function utcDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
}

export function startOfUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** "6 h 12 min", "45 min", "under a minute". */
export function duration(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "under a minute";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

/** Time left until the next 00:00 UTC, when the agent's daily limit resets. */
export function untilUtcMidnight(nowMs: number): string {
  return duration(startOfUtcDay(nowMs) + 86_400_000 - nowMs);
}

/** "4 s ago", "3 min ago". */
export function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** "0x1a2b…9f0e" or "A9008B…7F25"; the full value goes in the accessible name. */
export function shortHash(hash: string, head = 6, tail = 4): string {
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

/** "0xAB12…7F90". */
export function shortAddress(address: string): string {
  return shortHash(address, 6, 4);
}
