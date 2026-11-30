import { ConfigError, InstructionRefused, loadConfig, relayPause, REPLIES } from "@refundguard/agent";

export default {
  async fetch(request: Request) {
    if (request.method !== "POST") return Response.json({ ok: false, reply: "Use POST." }, { status: 405 });
    const body = (await request.json().catch(() => null)) as { text?: unknown; signature?: unknown } | null;
    if (!body || typeof body.text !== "string" || body.text.length > 4096 || typeof body.signature !== "object" || body.signature === null) {
      return Response.json({ ok: false, reply: "Send the signed text and its signature." }, { status: 400 });
    }
    try {
      const result = await relayPause(loadConfig(), { text: body.text, signature: body.signature as Parameters<typeof relayPause>[1]["signature"] });
      return Response.json({ ok: result.success, ...result }, { status: result.success ? 200 : 502 });
    } catch (err) {
      if (err instanceof InstructionRefused) return Response.json({ ok: false, reply: err.message }, { status: 403 });
      console.error(JSON.stringify({ event: "refundguard.instruct_failed", error: err instanceof ConfigError ? err.message : err instanceof Error ? err.name : "unknown" }));
      return Response.json({ ok: false, reply: REPLIES.unavailable }, { status: 503 });
    }
  },
};
