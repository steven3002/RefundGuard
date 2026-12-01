import { useQuery, useQueryClient } from "@tanstack/react-query";
import { signText } from "bowline";
import { useState } from "react";
import { formatEther } from "viem";
import { useAccount, useReadContract } from "wagmi";

import { MERCHANT_ADDRESS, SHOP_ADDRESS, VAULT_ADDRESS, shopAbi, vaultAbi } from "../../chain/generated/contracts.js";
import { COSMOS_CHAIN_ID, explorerTx, fetchAgentStatus, postApi } from "../../chain/rest.js";
import { AddressFull } from "../../ui/AddressFull.js";
import { Notice } from "../../ui/Notice.js";
import { refusalMessage } from "../../ui/refusals.js";
import { expiryIn, pauseText, randomNonce, refundApprovalText } from "./approvalText.js";

interface RelayAnswer {
  ok: boolean;
  reply?: string;
  txHash?: string;
}

/**
 * One open request. The amount and order the merchant signs for come from the vault and the shop on
 * chain, never from the server's list; if the two disagree, or the order has less left than was asked,
 * there is nothing to sign.
 */
function Request({ req, onDone }: { req: { id: number; orderId: number; amountWei: string; atUnix: number }; onDone: (r: RelayAnswer) => void }) {
  const { address } = useAccount();
  const onChain = useReadContract({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: "requests", args: [BigInt(req.id)] });
  const [busy, setBusy] = useState(false);
  const chainOrderId = onChain.data?.[0];
  const chainAmount = onChain.data?.[1];
  const order = useReadContract({ address: SHOP_ADDRESS, abi: shopAbi, functionName: "order", args: chainOrderId === undefined ? undefined : [chainOrderId], query: { enabled: chainOrderId !== undefined } });
  const payer = order.data?.payer;
  const failed = onChain.error || order.error;
  const mismatch = chainOrderId !== undefined && chainAmount !== undefined && (Number(chainOrderId) !== req.orderId || chainAmount !== BigInt(req.amountWei));
  const stillOwed = !!order.data && chainAmount !== undefined && order.data.amount - order.data.refunded >= chainAmount;
  const ready = !!address && !!payer && chainOrderId !== undefined && chainAmount !== undefined && !mismatch && stillOwed;

  async function approve() {
    if (!ready || !address || !payer || chainOrderId === undefined || chainAmount === undefined) return;
    setBusy(true);
    try {
      const text = refundApprovalText({ vault: VAULT_ADDRESS, orderId: chainOrderId, amountWei: chainAmount, payer, nonce: randomNonce(), expiry: expiryIn(3600) });
      const signed = await signText({ chainId: COSMOS_CHAIN_ID, signer: address, text });
      onDone(await postApi<RelayAnswer>("/api/approve", { text, signature: signed.raw }));
    } catch (err) {
      onDone({ ok: false, reply: refusalMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>#{req.id}</td>
      <td>#{chainOrderId === undefined ? req.orderId : chainOrderId.toString()}</td>
      <td>{chainAmount === undefined ? "…" : `${formatEther(chainAmount)} QOR`}</td>
      <td>{payer ? <AddressFull address={payer} /> : "…"}</td>
      <td>{new Date(req.atUnix * 1000).toISOString().slice(0, 16).replace("T", " ")}</td>
      <td>
        {failed ? (
          "Could not read this request from the chain."
        ) : mismatch ? (
          "The server's list does not match the chain. Reload."
        ) : order.data && !stillOwed ? (
          "Nothing left to refund on this order."
        ) : (
          <button onClick={approve} disabled={busy || !ready}>{busy ? "Sign in QoreX…" : "Approve and sign"}</button>
        )}
      </td>
    </tr>
  );
}

export function MerchantConsole() {
  const { address } = useAccount();
  const client = useQueryClient();
  const status = useQuery({ queryKey: ["agent-status"], queryFn: fetchAgentStatus, refetchInterval: 10_000 });
  const [result, setResult] = useState<RelayAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const done = (r: RelayAnswer) => {
    setResult(r);
    void client.invalidateQueries({ queryKey: ["agent-status"] });
  };

  async function setPaused(paused: boolean) {
    if (!address) return;
    setBusy(true);
    try {
      const text = pauseText({ vault: VAULT_ADDRESS, paused, nonce: randomNonce(), expiry: expiryIn(3600) });
      const signed = await signText({ chainId: COSMOS_CHAIN_ID, signer: address, text });
      done(await postApi<RelayAnswer>("/api/instruct", { text, signature: signed.raw }));
    } catch (err) {
      done({ ok: false, reply: refusalMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  if (!address) return <Notice>Connect the shop owner's QoreX account.</Notice>;
  const isMerchant = address.toLowerCase() === MERCHANT_ADDRESS.toLowerCase();
  return (
    <>
      <h2>Merchant console</h2>
      {!isMerchant && (
        <Notice kind="warn">
          Only the shop owner's account can sign approvals: <AddressFull address={MERCHANT_ADDRESS} />. Signatures from other accounts are refused on chain.
        </Notice>
      )}
      <p>Approvals and pause instructions are texts you sign in QoreX with your ML-DSA-87 key. The vault checks your signature on chain before it pays from the reserve or pauses.</p>
      {result && (
        <Notice kind={result.ok ? "ok" : "refused"}>
          {result.ok ? "Done on chain." : result.reply}{" "}
          {result.txHash && <a href={explorerTx(result.txHash)} target="_blank" rel="noreferrer">Transaction</a>}
        </Notice>
      )}
      <h3>Refunds waiting for your approval</h3>
      {status.error && <Notice kind="refused">{(status.error as Error).message}</Notice>}
      {status.data && status.data.openRequests.length === 0 && <p>No open requests.</p>}
      {status.data && status.data.openRequests.length > 0 && (
        <table>
          <thead><tr><th>Request</th><th>Order</th><th>Amount</th><th>Paid to</th><th>Asked (UTC)</th><th></th></tr></thead>
          <tbody>{status.data.openRequests.map((r) => <Request key={r.id} req={r} onDone={done} />)}</tbody>
        </table>
      )}
      <h3>Pause</h3>
      <p>Refunds are {status.data ? (status.data.paused ? "paused" : "running") : "…"}.</p>
      <button disabled={busy} onClick={() => setPaused(!status.data?.paused)}>
        {busy ? "Sign in QoreX…" : status.data?.paused ? "Resume refunds" : "Pause refunds"}
      </button>
    </>
  );
}
