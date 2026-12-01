import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";

import { postChat } from "../src/chain/chatApi.js";

const out = mkdtempSync(join(tmpdir(), "refundguard-web-build-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

function builtText(dir: string): string {
  let text = "";
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) text += builtText(p);
    else if (/\.(js|css|html)$/.test(entry.name)) text += readFileSync(p, "utf8");
  }
  return text;
}

describe("the production build", () => {
  it(
    "leaves out the development-only states preview, and keeps the error pages",
    async () => {
      // Vitest runs with NODE_ENV=test; a real production build needs production for its duration.
      const env = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      try {
        await build({ root: resolve(__dirname, ".."), mode: "production", logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
      } finally {
        process.env.NODE_ENV = env;
      }
      const text = builtText(out);
      expect(text).not.toContain("react.development");
      expect(text).not.toContain("Every state");
      expect(text).not.toContain("dev/states");
      expect(text).not.toContain("Demo data · development only");
      expect(text).toContain("Page not found.");
      expect(text).toContain("This page stopped working.");
      expect(text).toContain("The assistant isn't reachable right now.");
    },
    300_000,
  );
});

describe("a chat turn that doesn't reach the assistant", () => {
  const session = { text: "t", signature: {} };
  it("throws when the request never leaves the browser, so the page says it didn't arrive", async () => {
    const f = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(postChat({ session, message: "hi" }, f)).rejects.toThrow();
  });
  it("comes back without a reply when something other than the assistant answered", async () => {
    const f = (async () => new Response("proxy error", { status: 500 })) as unknown as typeof fetch;
    expect(await postChat({ session, message: "hi" }, f)).toEqual({ status: 500, answer: { ok: false } });
  });
  it("passes the assistant's own answer through", async () => {
    const f = (async () => Response.json({ ok: false, reply: "Please sign in again: the session is missing." }, { status: 401 })) as unknown as typeof fetch;
    const r = await postChat({ session, message: "hi" }, f);
    expect(r.status).toBe(401);
    expect(r.answer.reply).toBe("Please sign in again: the session is missing.");
  });
});
