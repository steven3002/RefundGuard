import { useState, type FormEvent } from "react";

import { explorerTx, postApi } from "../../chain/rest.js";
import { Notice } from "../../ui/Notice.js";
import { useSession } from "../session/useSession.js";

interface Line {
  from: "you" | "agent";
  text: string;
  txHash?: string;
  refused?: boolean;
}

interface ChatAnswer {
  ok: boolean;
  reply: string;
  action?: string;
  txHash?: string;
}

const MAX_TURNS = 20;

export function ChatPage() {
  const { address, session, signIn, signOut, signing, error } = useSession();
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const turns = lines.filter((l) => l.from === "you").length;

  async function send(e: FormEvent) {
    e.preventDefault();
    const message = draft.trim();
    if (!message || !session) return;
    setDraft("");
    setBusy(true);
    setLines((l) => [...l, { from: "you", text: message }]);
    const answer = await postApi<ChatAnswer>("/api/chat", { session: { text: session.text, signature: session.signature }, message });
    if (!answer.ok && /sign in again/i.test(answer.reply ?? "")) signOut();
    setLines((l) => [...l, { from: "agent", text: answer.reply ?? "No answer.", txHash: answer.txHash, refused: !answer.ok || answer.action === "refused" }]);
    setBusy(false);
  }

  if (!address) return <Notice>Connect QoreX to ask for a refund.</Notice>;
  if (!session) {
    return (
      <>
        <h2>Refund chat</h2>
        <p>Sign a short session text in QoreX so the assistant knows the request comes from your account. It moves no money and lasts two hours.</p>
        <button onClick={signIn} disabled={signing}>{signing ? "Sign in QoreX…" : "Sign the session text"}</button>
        {error && <Notice kind="refused">{error}</Notice>}
      </>
    );
  }
  return (
    <>
      <h2>Refund chat</h2>
      <p className="hint">The assistant can refund your own orders within the shop's limits. Larger refunds go to the shop owner for a signed approval.</p>
      <div className="chat" aria-live="polite">
        {lines.map((l, i) => (
          <div key={i} className={`bubble ${l.from}${l.refused ? " refused" : ""}`}>
            {l.text}
            {l.txHash && (
              <> <a href={explorerTx(l.txHash)} target="_blank" rel="noreferrer">Transaction</a></>
            )}
          </div>
        ))}
        {busy && <div className="bubble agent">Checking…</div>}
      </div>
      {turns >= MAX_TURNS ? (
        <Notice>This chat has reached its limit of {MAX_TURNS} messages. <button onClick={signOut}>Start a new session</button></Notice>
      ) : (
        <form onSubmit={send} className="composer">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} placeholder="For example: please refund order 3, it arrived damaged" disabled={busy} />
          <button disabled={busy || !draft.trim()}>Send</button>
        </form>
      )}
    </>
  );
}
