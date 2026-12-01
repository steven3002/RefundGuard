import { formatEther } from "viem";
import { useAccount, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { SHOP_ADDRESS, shopAbi } from "../../chain/generated/contracts.js";
import { explorerTx } from "../../chain/rest.js";
import { Notice } from "../../ui/Notice.js";
import { refusalMessage } from "../../ui/refusals.js";

const ITEMS = [
  { id: 1n, name: "Field notebook", blurb: "Small item: refunded instantly by the assistant." },
  { id: 2n, name: "Weatherproof jacket", blurb: "Large item: refunds need the shop owner's signed approval." },
];

function Item({ id, name, blurb }: (typeof ITEMS)[number]) {
  const { isConnected } = useAccount();
  const { data, error } = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "items", args: [id] });
  const buy = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: buy.data });
  const [price, active] = data ?? [0n, false];
  return (
    <article className="card">
      <h3>{name}</h3>
      <p>{blurb}</p>
      <p className="price">{error ? "Could not read the price" : !data ? "…" : active ? `${formatEther(price)} QOR` : "Not for sale"}</p>
      <button
        disabled={!isConnected || !data || !active || buy.isPending}
        onClick={() => buy.writeContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "buy", args: [id], value: price })}
      >
        {buy.isPending ? "Confirm in QoreX…" : "Buy"}
      </button>
      {buy.error && <Notice kind="refused">{refusalMessage(buy.error)}</Notice>}
      {receipt.isSuccess && (
        <Notice kind="ok">
          Paid. <a href={explorerTx(buy.data!)} target="_blank" rel="noreferrer">View the transaction</a> (switch the explorer to Testnet).
        </Notice>
      )}
    </article>
  );
}

function MyOrders() {
  const { address } = useAccount();
  const ids = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "ordersOf", args: address ? [address] : undefined, query: { enabled: !!address, refetchInterval: 8000 } });
  const orders = useReadContracts({
    contracts: (ids.data ?? []).map((orderId) => ({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order" as const, args: [orderId] as const })),
    query: { refetchInterval: 8000 },
  });
  if (!address) return <p>Connect QoreX to see your orders.</p>;
  if (!ids.data?.length) return <p>You have no orders yet.</p>;
  return (
    <table>
      <thead>
        <tr><th>Order</th><th>Item</th><th>Paid</th><th>Refunded</th><th>Date (UTC)</th></tr>
      </thead>
      <tbody>
        {ids.data.map((orderId, i) => {
          const o = orders.data?.[i]?.result as { itemId: bigint; amount: bigint; refunded: bigint; paidAt: bigint } | undefined;
          return (
            <tr key={orderId.toString()}>
              <td>#{orderId.toString()}</td>
              <td>{o ? ITEMS.find((it) => it.id === o.itemId)?.name ?? `Item ${o.itemId}` : "…"}</td>
              <td>{o ? `${formatEther(o.amount)} QOR` : "…"}</td>
              <td>{o ? `${formatEther(o.refunded)} QOR` : "…"}</td>
              <td>{o ? new Date(Number(o.paidAt) * 1000).toISOString().slice(0, 16).replace("T", " ") : "…"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ShopPage() {
  return (
    <>
      <h2>Shop</h2>
      <div className="grid">{ITEMS.map((it) => <Item key={it.id.toString()} {...it} />)}</div>
      <h2>Your orders</h2>
      <MyOrders />
      <p className="hint">Need a refund? Open the refund chat and give the order number.</p>
    </>
  );
}
