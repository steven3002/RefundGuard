import { SessionError, SessionUnavailable, chatTurn, loadConfig, REPLIES } from "@refundguard/agent";

export default {
  async fetch(request: Request) {
    if (request.method !== "POST") return Response.json({ ok: false, reply: "Use POST." }, { status: 405 });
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
      console.error(JSON.stringify({ event: "refundguard.chat_failed", error: err instanceof Error ? `${err.name}: ${err.message}` : "unknown" }));
      return Response.json({ ok: false, reply: REPLIES.unavailable }, { status: 503 });
    }
  },
};
