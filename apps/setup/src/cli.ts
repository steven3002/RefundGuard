/**
 * RefundGuard setup tool. The merchant runs it on their own machine:
 *
 *   init      make the agent key and the agent account (secrets saved locally, never printed)
 *   register  register the agent account's ML-DSA-87 key (after funding it)
 *   link      link the agent key to the refund float account with its spending rule
 *   window    open or renew the agent account's own EVM window, scoped to the vault
 *   env       print the settings for the hosting provider (secrets: run in your own terminal only)
 *   status    show the rule, the link's expiry, the window and balances
 *   revoke    end the agent key's link (--account merchant for a link made on the merchant's own account)
 */
import { parseArgs } from "node:util";

import { env } from "./commands/env.js";
import { init } from "./commands/init.js";
import { link } from "./commands/link.js";
import { register } from "./commands/register.js";
import { revoke } from "./commands/revoke.js";
import { status } from "./commands/status.js";
import { window } from "./commands/window.js";
import type { Network } from "./secretsFile.js";

const NETWORK: Network = {
  chainId: process.env.CHAIN_ID ?? "qorechain-diana",
  rest: process.env.CHAIN_REST ?? "https://api-testnet.qore.host",
  rpc: process.env.CHAIN_RPC ?? "https://rpc-testnet.qore.host",
  evmRpc: process.env.EVM_RPC ?? "https://evm-testnet.qore.host",
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    vault: { type: "string" },
    account: { type: "string", default: "float" },
    index: { type: "string", default: "0" },
    "per-refund": { type: "string", default: "50" },
    "per-day": { type: "string", default: "200" },
    days: { type: "string", default: "30" },
  },
});

const index = Number(values.index);
const commands: Record<string, () => Promise<void>> = {
  init,
  register: () => register(NETWORK),
  link: () => {
    if (!values.vault) throw new Error("link needs --vault 0x… (the deployed RefundVault).");
    return link(NETWORK, {
      vault: values.vault,
      perRefundQor: values["per-refund"],
      perDayQor: values["per-day"],
      days: Number(values.days),
    });
  },
  window: () => window(NETWORK, values.vault),
  env: () => env(NETWORK),
  status: () => status(NETWORK),
  revoke: () => {
    if (values.account !== "float" && values.account !== "merchant") throw new Error("--account must be float or merchant.");
    return revoke(NETWORK, { account: values.account, index });
  },
};

const name = positionals[0] ?? "status";
const run = commands[name];
if (!run) {
  console.error(`Unknown command "${name}". Use: ${Object.keys(commands).join(" | ")}`);
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
