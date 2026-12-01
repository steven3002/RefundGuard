/**
 * An error as a log line: its name and message, with URLs (an RPC or REST address may carry a key) and
 * key-sized hex strings (seeds, private keys) removed, and cut short.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return "unknown";
  return `${err.name}: ${err.message}`
    .replace(/https?:\/\/\S+/gi, "<url>")
    .replace(/(?:0x)?[0-9a-fA-F]{64,}/g, "<hex>")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

export function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event: `refundguard.${event}`, ...fields }));
}
