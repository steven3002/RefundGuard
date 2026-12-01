import { useConnectModal } from "@rainbow-me/rainbowkit";
import { Bot, LoaderCircle, RotateCw, Send, Wallet } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAccount, useReadContract, useReadContracts } from "wagmi";

import { postChat, safeReply, type ChatAnswer, type ReplyKind } from "../../chain/chatApi.js";
import { SHOP_ADDRESS, VAULT_ADDRESS, shopAbi } from "../../chain/generated/contracts.js";
import { useRuleAndRequests } from "../../chain/useRecord.js";
import { DecisionReceipt } from "../../ui/DecisionReceipt.js";
import { qorFromUqor, qorFromWei, shortAddress, utcTime } from "../../ui/format.js";
import { CompactMeter } from "../../ui/GuardrailMeter.js";
import { Notice } from "../../ui/Notice.js";
import { Unreachable } from "../../ui/States.js";
import { chatReceipt } from "../../ui/receiptModel.js";
import { useSession } from "../session/useSession.js";

const MAX_TURNS = 20;
const MAX_CHARS = 500;
const SUGGESTIONS = ["It arrived damaged.", "I changed my mind.", "It never arrived."];

type Line =
  | { from: "you"; text: string }
  | { from: "agent"; text: string; kind: ReplyKind; answer: ChatAnswer; message: string }
  | { from: "system"; text: string };

type Failure = { kind: "network" | "unreachable"; draft: string } | null;

/** The customer's orders that still have something to refund, for one-tap chips. */
function useMyOrders(address: `0x${string}` | undefined) {
  const ids = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "ordersOf", args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 10_000 } });
  const orders = useReadContracts({
    contracts: (ids.data ?? []).map((orderId) => ({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order" as const, args: [orderId] as const })),
    query: { refetchInterval: 10_000 },
  });
  const list = (ids.data ?? []).map((id, i) => ({ id, o: orders.data?.[i]?.result as { itemId: bigint; amount: bigint; refunded: bigint } | undefined }));
  return { all: list, open: list.filter((x) => x.o && x.o.refunded < x.o.amount).reverse(), loaded: ids.isSuccess };
}

const ITEM_NAMES: Record<string, string> = { "1": "Field notebook", "2": "Weatherproof jacket" };

export function ChatPage() {
  const { address, session, signIn, signOut, signing, error } = useSession();
  const { openConnectModal } = useConnectModal();
  const { perTxUqor, dailyUqor } = useRuleAndRequests();
  const [params] = useSearchParams();
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState(() => (params.get("order") && /^\d+$/.test(params.get("order")!) ? `Please refund order ${params.get("order")}. ` : ""));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);
  const orders = useMyOrders(address);
  const orderParam = params.get("order");
  const badOrderParam = orderParam !== null && !/^\d{1,12}$/.test(orderParam);
  const unknownOrder = orderParam !== null && !badOrderParam && orders.loaded && !orders.all.some((x) => x.id === BigInt(orderParam));
  const turns = lines.filter((l) => l.from === "you").length;
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [lines.length, busy]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const message = draft.trim();
    if (!message || !session || busy) return;
    setDraft("");
    setFailure(null);
    setBusy(true);
    setLines((l) => [...l, { from: "you", text: message }]);
    try {
      const { status, answer } = await postChat({ session: { text: session.text, signature: session.signature }, message });
      if (!answer.reply) {
        // No answer from the assistant's service at all (it isn't running here, or a proxy answered).
        setFailure({ kind: "unreachable", draft: message });
        setLines((l) => l.slice(0, -1));
      } else {
        const { text, kind } = safeReply(answer.reply);
        if (status === 401 || kind === "session") signOut();
        setLines((l) => [...l, { from: "agent", text, kind, answer, message }]);
      }
    } catch {
      setFailure({ kind: "network", draft: message });
      setLines((l) => l.slice(0, -1));
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    if (!failure) return;
    setDraft(failure.draft);
    setFailure(null);
  }

  const header = (
    <header className="border-b border-line pb-4">
      <p className="label text-muted">Customer</p>
      <h1 className="display mt-2 flex items-center gap-3 text-4xl sm:text-5xl">
        Refund assistant <span className="pill bg-ink text-sm text-white">AI</span>
      </h1>
      <div className="mt-3">
        <CompactMeter />
      </div>
      {session && address && (
        <p className="mt-2 text-sm text-muted">
          Signed in as <span className="font-mono text-ink">{shortAddress(address)}</span> until {utcTime(session.expiryUnix * 1000)} ·{" "}
          <button type="button" className="link font-normal" onClick={signOut}>
            Sign out
          </button>
        </p>
      )}
    </header>
  );

  if (!address) {
    return (
      <Shell>
        {header}
        <div className="panel mt-6">
          <p className="text-lg font-semibold">Connect QoreX to ask for a refund.</p>
          <p className="mt-1 text-sm text-muted">The assistant can refund orders paid from your account, within limits the chain enforces.</p>
          <button type="button" className="btn-primary mt-4" onClick={openConnectModal}>
            <Wallet aria-hidden="true" className="h-4 w-4" />
            Connect QoreX
          </button>
        </div>
      </Shell>
    );
  }

  if (!session) {
    return (
      <Shell>
        {header}
        <div className="panel mt-6">
          <p className="text-lg font-semibold">Sign once so the assistant knows it's you</p>
          <p className="mt-1 max-w-prose text-sm">
            Sign a short session text in QoreX so the assistant knows the request comes from your account. It moves no money and lasts two hours.
          </p>
          <button type="button" className="btn-primary mt-4" onClick={signIn} disabled={signing}>
            {signing && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
            {signing ? "Sign in QoreX…" : "Sign in with QoreX"}
          </button>
          <details className="mt-3 text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold">What will I sign?</summary>
            <p className="text-muted">One line of text, in this form:</p>
            <p className="mono-break mt-1 rounded-[12px] bg-paper p-3 text-xs">
              refundguard-v1|session|9800|{VAULT_ADDRESS}|{address}|&lt;a one-time number&gt;|&lt;the time it ends&gt;
            </p>
          </details>
          {error && (
            <Notice kind="refused" alert>
              {error}
            </Notice>
          )}
        </div>
      </Shell>
    );
  }

  const lastAgent = [...lines].reverse().find((l) => l.from === "agent") as Extract<Line, { from: "agent" }> | undefined;
  const showChips = !busy && (!lastAgent || lastAgent.kind === "clarify");

  return (
    <Shell>
      {header}
      {badOrderParam && <Notice kind="warn">This link names an order that isn't a whole number, so no order was chosen. Pick one of your orders below.</Notice>}
      {unknownOrder && <Notice kind="warn">Order #{orderParam} isn't one of your orders, so the assistant can't refund it to this account.</Notice>}
      <div className="mt-6 rounded-card bg-panel p-5 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          <Bot aria-hidden="true" className="h-4 w-4" />
          What the assistant can do
        </p>
        <p className="mt-1">
          It refunds orders paid from your account.{" "}
          {perTxUqor !== undefined ? `Up to ${qorFromUqor(perTxUqor)} is paid at once; more` : "Small refunds are paid at once; bigger ones"} goes to the shop owner for a signed approval. Name
          the order number in your message.
        </p>
      </div>

      <div className="mt-6 flex flex-col gap-4" aria-live="polite">
        {lines.map((l, i) =>
          l.from === "you" ? (
            <div key={i} className="max-w-[85%] self-end rounded-[22px] rounded-br-md bg-ink px-4 py-3 text-white">
              <span className="sr-only">You: </span>
              {l.text}
            </div>
          ) : l.from === "agent" ? (
            <AgentBubble key={i} line={l} perTxUqor={perTxUqor} dailyUqor={dailyUqor} hasOrders={orders.all.length > 0} />
          ) : (
            <p key={i} className="text-sm text-muted">
              {l.text}
            </p>
          ),
        )}
        {busy && (
          <div className="max-w-[85%] self-start rounded-[22px] rounded-bl-md bg-paper px-4 py-3 ring-1 ring-line" role="status">
            <p className="label mb-1 text-muted">Refund assistant (AI)</p>
            <p className="flex items-start gap-2 text-sm">
              <LoaderCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
              Checking your order against the shop's rules. If it's allowed, I'll pay it on chain and confirm.
            </p>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {failure && (
        <div className="mt-4" role="alert">
          {failure.kind === "network" ? (
            <Notice
              kind="warn"
              action={
                <button type="button" className="btn-secondary" onClick={retry}>
                  <RotateCw aria-hidden="true" className="h-4 w-4" />
                  Try again
                </button>
              }
            >
              Your message didn't reach the assistant. Nothing was paid.
            </Notice>
          ) : (
            <Unreachable what="assistant" onRetry={retry} />
          )}
        </div>
      )}

      <div className="sticky bottom-16 z-10 mt-6 bg-paper pb-2 pt-3 md:bottom-0">
        {turns >= MAX_TURNS ? (
          <Notice
            action={
              <button type="button" className="btn-primary" onClick={signOut}>
                Start a new session
              </button>
            }
          >
            This chat has reached its limit of {MAX_TURNS} messages. Please start a new session.
          </Notice>
        ) : (
          <>
            {showChips && orders.open.length > 0 && (
              <div className="-mx-1 mb-2 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Your orders">
                {orders.open.map(({ id, o }) => (
                  <button key={id.toString()} type="button" className="pill shrink-0 bg-panel py-2 text-ink hover:bg-checking-tint" onClick={() => setDraft(`Please refund order ${id}. `)}>
                    #{id.toString()} {ITEM_NAMES[o!.itemId.toString()] ?? `Item ${o!.itemId}`} · {qorFromWei(o!.amount - o!.refunded)}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={send} className="flex items-end gap-2">
              <label htmlFor="chat-message" className="sr-only">
                Your message
              </label>
              <textarea
                id="chat-message"
                rows={1}
                className="input min-h-12 flex-1 resize-none rounded-[24px] py-3"
                value={draft}
                maxLength={MAX_CHARS}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="For example: please refund order 3, it arrived damaged"
                disabled={busy}
              />
              <button className="btn-primary min-h-12" disabled={busy || !draft.trim()}>
                <Send aria-hidden="true" className="h-4 w-4" />
                Send
              </button>
            </form>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>Add a reason:</span>
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="pill min-h-8 bg-panel text-ink" onClick={() => setDraft((d) => `${d}${d && !d.endsWith(" ") ? " " : ""}${s}`)}>
                  {s}
                </button>
              ))}
              <span className="ml-auto">
                {turns} of {MAX_TURNS} messages{draft.length > MAX_CHARS - 80 ? ` · ${MAX_CHARS - draft.length} characters left` : ""}
              </span>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-[760px] px-4 py-8 sm:px-8">{children}</div>;
}

function AgentBubble({ line, perTxUqor, dailyUqor, hasOrders }: { line: Extract<Line, { from: "agent" }>; perTxUqor?: bigint; dailyUqor?: bigint; hasOrders: boolean }) {
  const receipt = chatReceipt(line.answer.ok ? line.answer : { ok: false }, line.kind, { message: line.message, perTxUqor, dailyUqor });
  return (
    <div className="max-w-[92%] self-start rounded-[22px] rounded-bl-md bg-paper px-4 py-3 ring-1 ring-line">
      <p className="label mb-1 text-muted">Refund assistant (AI)</p>
      <p>{line.text}</p>
      {line.kind === "not_your_order" && !hasOrders && (
        <p className="mt-2 text-sm">
          <Link className="link" to="/shop">
            Go to the shop
          </Link>
        </p>
      )}
      {receipt && <DecisionReceipt receipt={receipt} />}
    </div>
  );
}
