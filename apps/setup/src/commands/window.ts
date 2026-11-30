import { ensureWindow, formatQor } from "bowline/agent";

import { accountSigner, agentAccountOf, readSecrets, type Network } from "../secretsFile.js";

/** 300 agent transactions of up to 600,000 gas at a 200 gwei fee cap (0.12 QOR each), fees only. */
export const AGENT_WINDOW = {
  blocks: 17_280,
  maxTxs: 300,
  maxValueUqor: 300n * 120_000n,
  thresholds: { minBlocks: 600, minTxs: 3, minValueUqor: 1_000_000n },
};

/** Opens or renews the agent account's own EVM window, scoped to the vault only. */
export async function window(net: Network, vaultArg?: string): Promise<void> {
  const secrets = readSecrets();
  const vault = vaultArg ?? secrets.link?.vault;
  if (!vault) throw new Error("Pass --vault 0x… or run `link` first.");
  const account = await agentAccountOf(secrets);
  const { renewed, txHash, window: w } = await ensureWindow({
    rest: net.rest,
    account: accountSigner(account, net),
    allowedTargets: [vault],
    ...AGENT_WINDOW,
    memo: "open refund agent window",
  });
  console.log(renewed ? `Opened a new window (${renewed}): ${txHash}` : "The current window still serves; nothing sent.");
  console.log(
    `Window: ${w.live ? "live" : "not usable"}; ${w.remainingBlocks} blocks, ${w.remainingTxs} transactions, ` +
      `${formatQor(BigInt(w.remainingValue))} left; targets ${w.allowedTargets.join(", ")}`,
  );
}
