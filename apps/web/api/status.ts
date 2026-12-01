import { agentStatus, loadConfig } from "@refundguard/agent";

export default {
  async fetch() {
    try {
      return Response.json({ ok: true, ...(await agentStatus(loadConfig())) });
    } catch (err) {
      console.error(JSON.stringify({ event: "refundguard.status_failed", error: err instanceof Error ? `${err.name}: ${err.message}` : "unknown" }));
      return Response.json({ ok: false, reply: "The agent's status can't be read right now." }, { status: 503 });
    }
  },
};
