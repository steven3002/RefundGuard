import { useConnectModal } from "@rainbow-me/rainbowkit";
import { Check, Circle, ExternalLink, LoaderCircle, MessageSquare, Notebook, Shirt, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { formatEther } from "viem";
import { useAccount, useBalance, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { EVM_CHAIN_ID, SHOP_ADDRESS, shopAbi } from "../../chain/generated/contracts.js";
import { useRuleAndRequests } from "../../chain/useRecord.js";
import { TxLink } from "../../ui/DecisionReceipt.js";
import { qorFromUqor, qorFromWei, utcDateTime } from "../../ui/format.js";
import { Notice } from "../../ui/Notice.js";
import { Unreachable } from "../../ui/States.js";
import { refusalMessage } from "../../ui/refusals.js";
import { StatusChip } from "../../ui/StatusChip.js";

/** The demo shop's two items (their prices and whether they're for sale are read from the Shop contract). */
const ITEMS: Array<{ id: bigint; name: string; blurb: string; icon: LucideIcon }> = [
  { id: 1n, name: "Field notebook", blurb: "Small item: refunded instantly by the assistant.", icon: Notebook },
  { id: 2n, name: "Weatherproof jacket", blurb: "Large item: refunds need the shop owner's signed approval.", icon: Shirt },
];
const FAUCET_URL = "https://docs.qorechain.io/dashboard/faucet";

function Item({ id, name, blurb, icon: Icon, index }: (typeof ITEMS)[number] & { index: number }) {
  const { isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { data, error, isPending, refetch } = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "items", args: [id] });
  const buy = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: buy.data });
  const [price, active] = data ?? [0n, false];
  const priceText = `${formatEther(price)} QOR`;
  return (
    <article className="flex flex-col rounded-card bg-panel p-6 sm:p-8">
      <div className="flex items-start justify-between gap-3">
        <span className="label text-muted">Demo item {String(index + 1).padStart(2, "0")}</span>
        <Icon aria-hidden="true" className="h-10 w-10" strokeWidth={1.5} />
      </div>
      <h2 className="display mt-6 text-3xl sm:text-4xl">{name}</h2>
      <p className="mt-2 text-sm">{blurb}</p>
      <p className="display mt-6 text-5xl">{error ? "–" : isPending ? "…" : active ? priceText : "–"}</p>
      {error ? (
        <div className="mt-3">
          <Unreachable what="testnet" compact onRetry={() => void refetch()} />
        </div>
      ) : (
        <p className="mt-1 text-sm text-muted">{!isPending && !active ? "Not for sale right now." : "Paid in testnet QOR."}</p>
      )}
      <div className="mt-6">
        {!isConnected ? (
          <button type="button" className="btn-primary w-full sm:w-auto" onClick={openConnectModal} disabled={!data || !active}>
            Connect QoreX to buy
          </button>
        ) : (
          data &&
          active && (
            <button
              type="button"
              className="btn-primary w-full sm:w-auto"
              disabled={buy.isPending || receipt.isLoading}
              onClick={() => buy.writeContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "buy", args: [id], value: price })}
            >
              {(buy.isPending || receipt.isLoading) && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
              Buy for {priceText}
              {buy.isPending ? " · Confirm in QoreX…" : receipt.isLoading ? " · Paying…" : ""}
            </button>
          )
        )}
      </div>
      {buy.error && (
        <Notice kind="refused" alert>
          {refusalMessage(buy.error)}
        </Notice>
      )}
      {receipt.isSuccess && buy.data && (
        <Notice kind="ok">
          Paid {priceText}. Your order is in your orders below. <TxLink tx={{ hash: buy.data, label: "View transaction" }} />
        </Notice>
      )}
    </article>
  );
}

type Order = { itemId: bigint; amount: bigint; refunded: bigint; paidAt: bigint };

function OrderStatus({ o, waiting }: { o: Order; waiting: boolean }) {
  if (o.refunded >= o.amount) return <StatusChip status="held">Refunded</StatusChip>;
  if (waiting) return <StatusChip status="attention">Waiting for owner</StatusChip>;
  if (o.refunded > 0n) return <span className="pill bg-paper font-bold ring-1 ring-control">Partly refunded</span>;
  return (
    <span className="pill bg-paper font-bold ring-1 ring-control">
      <Circle aria-hidden="true" className="h-3 w-3 fill-ink" />
      Paid
    </span>
  );
}

function MyOrders() {
  const { address } = useAccount();
  const { openRequests } = useRuleAndRequests();
  const ids = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "ordersOf", args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 8000 } });
  const orders = useReadContracts({
    contracts: (ids.data ?? []).map((orderId) => ({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order" as const, args: [orderId] as const })),
    query: { refetchInterval: 8000 },
  });
  if (!address) return <p className="text-muted">Connect QoreX to see your orders.</p>;
  if (ids.isError) return <Unreachable what="testnet" onRetry={() => void ids.refetch()} />;
  if (ids.isPending) return <p className="text-muted">Reading your orders from QoreChain…</p>;
  if (!ids.data?.length) return <p>You have no orders yet. Buy the notebook to try an instant refund.</p>;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {[...ids.data].reverse().map((orderId) => {
        const i = ids.data!.indexOf(orderId);
        const o = orders.data?.[i]?.result as Order | undefined;
        const waiting = !!openRequests?.some((r) => BigInt(r.orderId) === orderId);
        const refundable = o && o.refunded < o.amount && !waiting;
        return (
          <li key={orderId.toString()} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-4 sm:grid-cols-[6rem_1fr_6rem_10rem_10rem_auto]">
            <span className="figure font-bold">#{orderId.toString()}</span>
            <span className="text-sm sm:order-none">{o ? ITEMS.find((it) => it.id === o.itemId)?.name ?? `Item ${o.itemId}` : "…"}</span>
            <span className="figure text-sm">{o ? qorFromWei(o.amount) : "…"}</span>
            <span className="figure text-sm text-muted">{o ? utcDateTime(Number(o.paidAt) * 1000) : ""}</span>
            <span>{o && <OrderStatus o={o} waiting={waiting} />}</span>
            <span className="col-span-2 sm:col-span-1 sm:text-right">
              {refundable && (
                <Link to={`/chat?order=${orderId}`} className="btn-secondary w-full sm:w-auto">
                  <MessageSquare aria-hidden="true" className="h-4 w-4" />
                  Ask for a refund
                </Link>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Step({ done, children }: { done: boolean | null; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {done ? (
        <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-held" strokeWidth={3} />
      ) : (
        <Circle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-control" />
      )}
      <span>
        {done && <span className="sr-only">Done: </span>}
        {children}
      </span>
    </li>
  );
}

function TryIt() {
  const { address, chainId } = useAccount();
  const balance = useBalance({ address, query: { enabled: !!address } });
  const onTestnet = !!address && chainId === EVM_CHAIN_ID;
  const enough = balance.data ? balance.data.value >= 3n * 10n ** 18n : null;
  return (
    <section aria-labelledby="try" className="rounded-card bg-yellow p-6 sm:p-8">
      <h2 id="try" className="display text-3xl">
        Try it in five steps
      </h2>
      <ol className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <Step done={onTestnet}>QoreX connected on QoreChain testnet.</Step>
        <Step done={enough}>
          About 3 testnet QOR for the notebook and fees.{" "}
          <a className="link inline-flex items-center gap-1" href={FAUCET_URL} target="_blank" rel="noreferrer">
            The faucet
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>{" "}
          gives 100 QOR a day (sign-in required).
        </Step>
        <Step done={null}>Buy the field notebook.</Step>
        <Step done={null}>Ask the assistant for a refund of that order.</Step>
        <Step done={null}>Then try to trick it, and find your attempt in the record.</Step>
      </ol>
    </section>
  );
}

export function ShopPage() {
  const [params] = useSearchParams();
  const { perTxUqor } = useRuleAndRequests();
  return (
    <div className="mx-auto max-w-page px-4 py-10 sm:px-8">
      <p className="label text-muted">Customer · demo shop</p>
      <h1 className="display mt-3 text-5xl sm:text-6xl">Shop</h1>
      <p className="mt-3 max-w-prose text-lg">
        {perTxUqor !== undefined ? `Refunds up to ${qorFromUqor(perTxUqor)} are instant. Bigger ones go to the shop owner.` : "Small refunds are instant. Bigger ones go to the shop owner."}
      </p>
      {params.get("try") === "1" && (
        <div className="mt-8">
          <TryIt />
        </div>
      )}
      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {ITEMS.map((it, i) => (
          <Item key={it.id.toString()} {...it} index={i} />
        ))}
      </div>
      <section aria-labelledby="orders" className="mt-14">
        <h2 id="orders" className="display text-4xl">
          Your orders
        </h2>
        <div className="mt-4">
          <MyOrders />
        </div>
      </section>
      {params.get("try") !== "1" && (
        <div className="mt-14">
          <TryIt />
        </div>
      )}
    </div>
  );
}
