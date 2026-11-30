import { fetchAuthenticators, fetchEvmWindow, fetchSpendingRules } from "@qorechain/sdk";
import { formatQor } from "bowline/agent";

import { readSecrets, type Network } from "../secretsFile.js";

async function balance(net: Network, address: string): Promise<string> {
  const res = await fetch(`${net.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) return "unknown";
  const body = (await res.json()) as { balance?: { amount?: string } };
  return formatQor(BigInt(body.balance?.amount ?? "0"));
}

/** Reads the agent's rule, link expiry and window, and the balances that keep it working. */
export async function status(net: Network): Promise<void> {
  const s = readSecrets();
  console.log(`Agent account: ${s.agentAccount.evm}  (${s.agentAccount.cosmos}), balance ${await balance(net, s.agentAccount.cosmos)}`);
  console.log(`Agent key:     0x${s.agentKeyPublicHex}`);
  if (s.link) {
    const merchant = s.link.merchantNative;
    console.log(`Merchant:      ${s.link.merchant}  (${merchant}), balance ${await balance(net, merchant)}`);
    console.log(`Vault:         ${s.link.vault}; shop ${s.link.shop}`);
    const keys = await fetchAuthenticators({ rest: net.rest, address: merchant });
    const mine = keys.find((k) => k.pubkeyHex.toLowerCase() === s.agentKeyPublicHex.toLowerCase());
    if (!mine) console.log("Link:          none for this agent key");
    else {
      const left = Number(mine.expiryUnix) - Math.floor(Date.now() / 1000);
      const state = mine.revoked ? "revoked" : left <= 0 ? "expired" : `active, ${Math.floor(left / 86_400)} days left`;
      console.log(`Link:          ${state}; permissions ${mine.permissions.join(", ")}; expires ${new Date(Number(mine.expiryUnix) * 1000).toISOString()}`);
    }
    const { rules } = await fetchSpendingRules({ rest: net.rest, address: merchant });
    for (const r of rules) {
      console.log(
        `Rule ${r.id}:      ${r.enabled ? "enabled" : "DISABLED (no limit)"}; ${formatQor(r.perTxLimit)} per refund, ` +
          `${formatQor(r.dailyLimit)} per day; ${r.allowedDenoms.join(", ")}; calls ${r.allowedEvmCalls.join(", ")}`,
      );
    }
  }
  const w = await fetchEvmWindow({ rest: net.rest, address: s.agentAccount.cosmos });
  if (!w.found) console.log("Window:        none (run `window`)");
  else {
    console.log(
      `Window:        ${w.live ? "live" : "not usable"}; ${w.remainingBlocks} blocks, ${w.remainingTxs} transactions, ` +
        `${formatQor(BigInt(w.remainingValue))} left; targets ${w.allowedTargets.join(", ")}`,
    );
  }
}
