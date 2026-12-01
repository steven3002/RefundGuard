import { describeError, InstructionRefused, InstructionUnavailable, loadConfig, relayApproval, REPLIES, routeAllowedFor } from "@refundguard/agent";

/** The caller's address as the host reports it (Vercel sets `x-forwarded-for`); used only to spread the allowance fairly. */
const sourceOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

export default {
  async fetch(request: Request) {
    if (request.method !== "POST") return Response.json({ ok: false, reply: "Use POST." }, { status: 405 });
    if (!routeAllowedFor(sourceOf(request))) return Response.json({ ok: false, reply: "Too many requests. Please try again in a minute." }, { status: 429 });
    const body = (await request.json().catch(() => null)) as { text?: unknown; signature?: unknown } | null;
    if (!body || typeof body.text !== "string" || typeof body.signature !== "object" || body.signature === null) {
      return Response.json({ ok: false, reply: "Send the signed text and its signature." }, { status: 400 });
    }
    try {
      const result = await relayApproval(loadConfig(), { text: body.text, signature: body.signature as Parameters<typeof relayApproval>[1]["signature"] });
      return Response.json({ ok: result.success, ...result }, { status: result.success ? 200 : 502 });
    } catch (err) {
      if (err instanceof InstructionRefused) return Response.json({ ok: false, reply: err.message }, { status: 403 });
      if (err instanceof InstructionUnavailable) return Response.json({ ok: false, reply: err.message }, { status: 503 });
      console.error(JSON.stringify({ event: "refundguard.approve_failed", error: describeError(err) }));
      return Response.json({ ok: false, reply: REPLIES.unavailable }, { status: 503 });
    }
  },
};
