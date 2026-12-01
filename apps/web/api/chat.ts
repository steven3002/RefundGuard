import { describeError, SessionError, SessionUnavailable, chatTurn, loadConfig, REPLIES, routeAllowedFor } from "@refundguard/agent";

/** The caller's address as the host reports it (Vercel sets `x-forwarded-for`); used only to spread the allowance fairly. */
const sourceOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

export default {
  async fetch(request: Request) {
    if (request.method !== "POST") return Response.json({ ok: false, reply: "Use POST." }, { status: 405 });
    if (!routeAllowedFor(sourceOf(request))) return Response.json({ ok: false, reply: "Too many requests. Please try again in a minute." }, { status: 429 });
    const body = (await request.json().catch(() => null)) as { session?: unknown; message?: unknown } | null;
    if (!body || typeof body.session !== "object" || body.session === null) {
      return Response.json({ ok: false, reply: "Please sign in again: the session is missing." }, { status: 401 });
    }
    try {
      const result = await chatTurn(loadConfig(), { session: body.session as Parameters<typeof chatTurn>[1]["session"], message: body.message });
      return Response.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof SessionError) return Response.json({ ok: false, reply: err.message }, { status: 401 });
      if (err instanceof SessionUnavailable) return Response.json({ ok: false, reply: err.message }, { status: 503 });
      console.error(JSON.stringify({ event: "refundguard.chat_failed", error: describeError(err) }));
      return Response.json({ ok: false, reply: REPLIES.unavailable }, { status: 503 });
    }
  },
};
