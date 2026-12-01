import { describeError, agentStatus, loadConfig, routeAllowedFor } from "@refundguard/agent";

/** The caller's address as the host reports it (Vercel sets `x-forwarded-for`); used only to spread the allowance fairly. */
const sourceOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

export default {
  async fetch(request: Request) {
    if (!routeAllowedFor(sourceOf(request))) return Response.json({ ok: false, reply: "Too many requests. Please try again in a minute." }, { status: 429 });
    try {
      return Response.json({ ok: true, ...(await agentStatus(loadConfig())) });
    } catch (err) {
      console.error(JSON.stringify({ event: "refundguard.status_failed", error: describeError(err) }));
      return Response.json({ ok: false, reply: "The agent's status can't be read right now." }, { status: 503 });
    }
  },
};
