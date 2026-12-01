import { fetchAuthenticators, fetchEvmWindow, fetchSpendingRules } from "@qorechain/sdk";
import { formatQor } from "bowline/agent";
import { toFunctionSelector } from "viem";

import { readSecrets, type Network } from "../secretsFile.js";

async function balance(net: Network, address: string): Promise<string> {
  const res = await fetch(`${net.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!res.ok) return "unknown (could not read)";
  const body = (await res.json()) as { balance?: { amount?: string } };
  return formatQor(BigInt(body.balance?.amount ?? "0"));
}

/** Reads the agent's rule, link expiry and window, and the balances that keep it working. */
export async function status(net: Network): Promise<void> {
  const s = readSecrets();
  console.log(`Agent account: ${s.agentAccount.evm}  (${s.agentAccount.cosmos}), balance ${await balance(net, s.agentAccount.cosmos)}`);
  console.log(`Agent key:     0x${s.agentKeyPublicHex}`);
  if (s.floatAccount) console.log(`Float account: ${s.floatAccount.evm}  (${s.floatAccount.cosmos}), balance ${await balance(net, s.floatAccount.cosmos)}`);
  if (s.link) {
    console.log(`Merchant:      ${s.link.merchant}  (${s.link.merchantNative}), balance ${await balance(net, s.link.merchantNative)}`);
    console.log(`Vault:         ${s.link.vault}; shop ${s.link.shop}`);
    const owner = s.link.refunderNative;
    const keys = (await fetchAuthenticators({ rest: net.rest, address: owner })).filter((k) => k.pubkeyHex.toLowerCase() === s.agentKeyPublicHex.toLowerCase());
    const now = Math.floor(Date.now() / 1000);
    const active = keys.filter((k) => !k.revoked && Number(k.expiryUnix) > now);
    if (keys.length === 0) console.log("Link:          none for this agent key");
    else if (active.length === 0) console.log(`Link:          none active (${keys.length} entries, all revoked or expired)`);
    else {
      const k = active.reduce((a, b) => (a.expiryUnix > b.expiryUnix ? a : b));
      console.log(`Link:          active, ${Math.floor((Number(k.expiryUnix) - now) / 86_400)} days left; permissions ${k.permissions.join(", ")}; expires ${new Date(Number(k.expiryUnix) * 1000).toISOString()}`);
      if (active.length > 1) console.log(`WARNING:       ${active.length} active links for this key; revoke and link once.`);
    }
    const { rules } = await fetchSpendingRules({ rest: net.rest, address: owner });
    const want = `${s.link.vault.toLowerCase()}/${toFunctionSelector("refund(uint256)")}`;
    for (const r of rules) {
      console.log(
        `Rule ${r.id}:      ${r.enabled ? "enabled" : "DISABLED (no limit)"}; ${formatQor(r.perTxLimit)} per refund, ` +
          `${formatQor(r.dailyLimit)} per day; ${r.allowedDenoms.join(", ")}; calls ${r.allowedEvmCalls.join(", ")}`,
      );
      if (r.enabled && !r.allowedEvmCalls.some((c) => c.toLowerCase() === want)) console.log(`WARNING:       rule ${r.id} does not allow ${want}: this vault's refunds will be refused.`);
    }
    if (rules.length === 0) console.log("WARNING:       no spending rule on the float account.");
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
