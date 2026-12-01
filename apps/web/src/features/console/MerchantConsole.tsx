import { useQueryClient } from "@tanstack/react-query";
import { signText } from "bowline";
import { Copy, LoaderCircle, PenLine, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAccount, useReadContract } from "wagmi";

import { MERCHANT_ADDRESS, SHOP_ADDRESS, VAULT_ADDRESS, shopAbi, vaultAbi } from "../../chain/generated/contracts.js";
import { COSMOS_CHAIN_ID, postApi } from "../../chain/rest.js";
import { useRuleAndRequests } from "../../chain/useRecord.js";
import { AddressFull } from "../../ui/AddressFull.js";
import { TxLink } from "../../ui/DecisionReceipt.js";
import { duration, qorFromUqor, qorFromWei, utcDateTime } from "../../ui/format.js";
import { useNow } from "../../ui/GuardrailMeter.js";
import { Notice } from "../../ui/Notice.js";
import { refusalMessage } from "../../ui/refusals.js";
import { StatusChip } from "../../ui/StatusChip.js";
import { ViewerBanner, useIsOwner } from "../dashboard/Dashboard.js";
import { expiryIn, randomNonce, refundApprovalText } from "./approvalText.js";

interface RelayAnswer {
  ok: boolean;
  reply?: string;
  txHash?: string;
}

type Req = { id: number; orderId: number; amountWei: string; atUnix: number };
const ITEM_NAMES: Record<string, string> = { "1": "Field notebook", "2": "Weatherproof jacket" };
/** A signed approval stays valid for an hour; the text is rebuilt if the detail has been open longer than this. */
const TEXT_TTL_MS = 50 * 60_000;

/**
 * One open request. The amount and order the merchant signs for come from the vault and the shop on
 * chain, never from the server's list; if the two disagree, or the order has less left than was asked,
 * there is nothing to sign.
 */
function RequestDetail({ req, reserveWei, onClose, onDone }: { req: Req; reserveWei?: string; onClose: () => void; onDone: () => void }) {
  const { address, isOwner } = useIsOwner();
  const { perTxUqor } = useRuleAndRequests();
  const onChain = useReadContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: "requests", args: [BigInt(req.id)] });
  const chainOrderId = onChain.data?.[0];
  const chainAmount = onChain.data?.[1];
  const order = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order", args: chainOrderId === undefined ? undefined : [chainOrderId], query: { enabled: chainOrderId !== undefined } });
  const payer = order.data?.payer;
  const failed = onChain.error || order.error;
  const mismatch = chainOrderId !== undefined && chainAmount !== undefined && (Number(chainOrderId) !== req.orderId || chainAmount !== BigInt(req.amountWei));
  const stillOwed = !!order.data && chainAmount !== undefined && order.data.amount - order.data.refunded >= chainAmount;
  const reserve = reserveWei !== undefined ? BigInt(reserveWei) : undefined;
  const reserveShort = reserve !== undefined && chainAmount !== undefined && reserve < chainAmount;
  const ready = !!address && !!payer && chainOrderId !== undefined && chainAmount !== undefined && !mismatch && stillOwed && !reserveShort;

  const [built, setBuilt] = useState<{ text: string; at: number; key: string } | null>(null);
  const [phase, setPhase] = useState<"idle" | "sign" | "send">("idle");
  const [result, setResult] = useState<RelayAnswer | null>(null);
  const [copied, setCopied] = useState(false);
  // The exact text QoreX will be asked to sign, built only from what the chain says, and rebuilt before it could expire.
  const now = useNow(60_000);
  useEffect(() => {
    if (!payer || chainOrderId === undefined || chainAmount === undefined || mismatch) return setBuilt(null);
    if (built && built.key === `${chainOrderId}-${chainAmount}-${payer}` && now - built.at < TEXT_TTL_MS) return;
    const text = refundApprovalText({ vault: VAULT_ADDRESS, orderId: chainOrderId, amountWei: chainAmount, payer, nonce: randomNonce(), expiry: expiryIn(3600) });
    setBuilt({ text, at: Date.now(), key: `${chainOrderId}-${chainAmount}-${payer}` });
  }, [payer, chainOrderId, chainAmount, mismatch, built, now]);
  const text = built?.text ?? null;

  async function approve() {
    if (!ready || !address || !text) return;
    setResult(null);
    setPhase("sign");
    try {
      const signed = await signText({ chainId: COSMOS_CHAIN_ID, signer: address, text });
      setPhase("send");
      const answer = await postApi<RelayAnswer>("/api/approve", { text, signature: signed.raw });
      setResult(answer.reply || answer.ok ? answer : { ok: false, reply: "The agent's service isn't reachable right now, so your signed approval wasn't sent. Nothing was paid." });
      setBuilt(null);
      onDone();
    } catch (err) {
      setResult({ ok: false, reply: refusalMessage(err) });
    } finally {
      setPhase("idle");
    }
  }

  const amount = chainAmount !== undefined ? qorFromWei(chainAmount) : qorFromWei(req.amountWei);
  return (
    <section aria-labelledby={`req-${req.id}`} className="rounded-card bg-paper p-6 ring-1 ring-line sm:p-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label text-muted">Refund request #{req.id}</p>
          <h2 id={`req-${req.id}`} className="display mt-2 text-4xl">
            Order #{chainOrderId === undefined ? req.orderId : chainOrderId.toString()} · {amount}
          </h2>
        </div>
        <button type="button" className="btn-quiet" onClick={onClose} aria-label="Not now: close this request">
          <X aria-hidden="true" className="h-4 w-4" />
          Not now
        </button>
      </div>
      {failed ? (
        <Notice kind="warn">This request couldn't be read from the chain right now.</Notice>
      ) : mismatch ? (
        <Notice kind="warn">The server's list does not match the chain. Reload.</Notice>
      ) : order.data && !stillOwed ? (
        <Notice kind="info">Nothing left to refund on this order.</Notice>
      ) : null}
      <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="label text-muted">The order</dt>
          <dd className="mt-1">
            {order.data ? (
              <>
                {ITEM_NAMES[order.data.itemId.toString()] ?? `Item ${order.data.itemId}`}, paid {qorFromWei(order.data.amount)} on {utcDateTime(Number(order.data.paidAt) * 1000)}
              </>
            ) : (
              "Reading the order…"
            )}
          </dd>
        </div>
        <div>
          <dt className="label text-muted">Why it's here</dt>
          <dd className="mt-1">
            {perTxUqor !== undefined && chainAmount !== undefined
              ? chainAmount / 10n ** 12n > perTxUqor
                ? `${amount} is over the agent's ${qorFromUqor(perTxUqor)} per-refund limit.`
                : "The agent sent it to you for a signed approval."
              : "It needs your signed approval."}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="label text-muted">Pay to (the order's payer)</dt>
          <dd className="mt-1">{payer ? <AddressFull address={payer} /> : "Reading the payer…"}</dd>
        </div>
        <div>
          <dt className="label text-muted">The customer's reason</dt>
          <dd className="mt-1 text-muted">Stored only as a hash on chain.</dd>
        </div>
        <div>
          <dt className="label text-muted">Reserve</dt>
          <dd className="figure mt-1">
            {reserve === undefined ? "couldn't be read" : chainAmount !== undefined && !reserveShort ? `${qorFromWei(reserve)} → ${qorFromWei(reserve - chainAmount)} after this refund` : qorFromWei(reserve)}
          </dd>
        </div>
      </dl>
      {reserveShort && (
        <Notice kind="warn">
          The reserve holds {qorFromWei(reserve!)}; this refund needs {amount}. Top up the reserve first.
        </Notice>
      )}
      {text && (
        <details className="mt-5 text-sm">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold">The exact text QoreX will ask you to sign</summary>
          <p className="mono-break rounded-[12px] bg-panel p-3 text-xs">{text}</p>
        </details>
      )}
      <div className="mt-6 border-t border-line pt-5">
        {isOwner ? (
          <>
            <p className="text-sm font-semibold">Paying can't be undone.</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" className="btn-primary" disabled={!ready || phase !== "idle"} onClick={() => void approve()}>
                {phase !== "idle" ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <PenLine aria-hidden="true" className="h-4 w-4" />}
                Sign and pay {amount}
              </button>
              <button type="button" className="btn-secondary" onClick={onClose}>
                Not now
              </button>
            </div>
            {phase === "sign" && <p className="mt-3 text-sm" role="status">Waiting for your signature in QoreX…</p>}
            {phase === "send" && (
              <p className="mt-3 text-sm" role="status">
                Sending to the vault: it checks your post-quantum signature, then pays from the reserve.
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-sm">
              Only the shop owner's account can sign approvals: <AddressFull address={MERCHANT_ADDRESS} />. Signatures from other accounts are refused on chain.
            </p>
            <button
              type="button"
              className="btn-secondary mt-3"
              onClick={() => {
                void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true));
              }}
            >
              <Copy aria-hidden="true" className="h-4 w-4" />
              {copied ? "Link copied" : "Copy link for the owner"}
            </button>
          </>
        )}
        <p className="mt-3 text-xs text-muted">If you don't sign, nothing is paid and the request stays here. There is no on-chain reject.</p>
      </div>
      {result && (
        <Notice kind={result.ok ? "ok" : "refused"} alert={!result.ok}>
          {result.ok ? `Paid ${amount} from the reserve. The vault verified your post-quantum signature.` : result.reply}{" "}
          {result.txHash && <TxLink tx={{ hash: result.txHash, label: "View transaction" }} />}
        </Notice>
      )}
    </section>
  );
}

export function MerchantConsole() {
  const now = useNow(30_000);
  const { address } = useAccount();
  const client = useQueryClient();
  const { openRequests, reserveWei, loading, failed } = useRuleAndRequests();
  const [params, setParams] = useSearchParams();
  const requestParam = params.get("request");
  const selected = requestParam !== null && /^\d{1,9}$/.test(requestParam) ? Number(requestParam) : null;
  const setSelected = (id: number | null) => setParams(id === null ? {} : { request: String(id) }, { replace: true });
  const current = openRequests?.find((r) => r.id === selected) ?? null;
  const badRequest = requestParam !== null && selected === null;
  const goneRequest = selected !== null && !!openRequests && !current;
  const done = () => {
    void client.invalidateQueries({ queryKey: ["agent-status"] });
    void client.invalidateQueries({ queryKey: ["chain-facts"] });
  };

  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label text-muted">Shop owner</p>
          <h1 className="display mt-3 text-5xl sm:text-6xl">Approvals</h1>
        </div>
        <ViewerBanner />
      </div>
      <p className="mt-3 max-w-prose text-muted">
        Approvals are texts you sign in QoreX with your ML-DSA-87 key. The vault checks your signature on chain before it pays from the reserve.
        {!address && " Connect the shop owner's QoreX account to sign."}
      </p>
      {badRequest && <Notice kind="warn">This link names a request that isn't a whole number. Choose a request from the list.</Notice>}
      {goneRequest && <Notice kind="info">Request #{selected} isn't waiting any more: it may already be paid, or it doesn't exist. Check the record.</Notice>}
      <div className="mt-8 grid gap-6 lg:grid-cols-[20rem_1fr]">
        <section aria-labelledby="waiting-list" className={current ? "hidden lg:block" : ""}>
          <h2 id="waiting-list" className="label font-bold">
            Waiting ({openRequests ? openRequests.length : "–"})
          </h2>
          {loading && <p className="mt-3 text-sm text-muted">Reading the requests from QoreChain…</p>}
          {failed && <Notice kind="warn">The requests can't be read right now.</Notice>}
          {openRequests && openRequests.length === 0 && <p className="mt-3 text-lg font-semibold">No refunds are waiting for you.</p>}
          <ul className="mt-3 space-y-2">
            {openRequests?.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setSelected(r.id)}
                  aria-current={selected === r.id}
                  className={`flex w-full items-center justify-between gap-3 rounded-[18px] px-4 py-3 text-left ${selected === r.id ? "bg-ink text-white" : "bg-panel hover:bg-checking-tint"}`}
                >
                  <span>
                    <span className="block font-semibold">
                      #{r.id} · order #{r.orderId}
                    </span>
                    <span className="block text-xs opacity-80">asked {duration(now - r.atUnix * 1000)} ago</span>
                  </span>
                  <span className="figure font-bold">{qorFromWei(r.amountWei)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div>
          {current ? (
            <RequestDetail key={current.id} req={current} reserveWei={reserveWei} onClose={() => setSelected(null)} onDone={done} />
          ) : (
            openRequests &&
            openRequests.length > 0 && (
              <div className="hidden rounded-card bg-panel p-8 lg:block">
                <StatusChip status="attention">Waiting for you</StatusChip>
                <p className="mt-3">Choose a request to see the order, the payer, the reserve and the exact text you'd sign.</p>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
