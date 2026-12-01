import { getAddress, parseAbi, type PublicClient } from "viem";

import type { AgentConfig } from "../config.js";

const VAULT = parseAbi([
  "function merchant() view returns (address)",
  "function refunder() view returns (address)",
  "function agentAccount() view returns (address)",
  "function shop() view returns (address)",
  "function cosmosChainId() view returns (string)",
]);
const SHOP = parseAbi(["function vault() view returns (address)"]);

/** The settings do not describe the deployed contracts; nothing is sent until they do. */
export class DeploymentMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeploymentMismatch";
  }
}

const verified = new Set<string>();

/**
 * Checks once per instance that the settings (merchant, refund float account, agent account, shop, chain
 * id) are the ones the vault was deployed with, so approvals, links and refunds all name the same
 * accounts. A failed read or a difference is an error, never a pass.
 */
export async function assertDeployment(
  config: AgentConfig,
  deps: { client: Pick<PublicClient, "readContract">; agentEvm: string },
): Promise<void> {
  const key = [config.vault, config.shop, config.merchant, config.refunder, deps.agentEvm, config.chainId].join("|").toLowerCase();
  if (verified.has(key)) return;
  const read = <T>(address: `0x${string}`, abi: typeof VAULT | typeof SHOP, functionName: string) =>
    deps.client.readContract({ address, abi, functionName } as never) as Promise<T>;
  const [merchant, refunder, agent, shop, chainId, shopVault] = await Promise.all([
    read<string>(config.vault, VAULT, "merchant"),
    read<string>(config.vault, VAULT, "refunder"),
    read<string>(config.vault, VAULT, "agentAccount"),
    read<string>(config.vault, VAULT, "shop"),
    read<string>(config.vault, VAULT, "cosmosChainId"),
    read<string>(config.shop, SHOP, "vault"),
  ]);
  const same = (a: string, b: string) => getAddress(a) === getAddress(b);
  if (!same(merchant, config.merchant)) throw new DeploymentMismatch("MERCHANT_ADDRESS is not the merchant this vault was deployed with.");
  if (!same(refunder, config.refunder)) throw new DeploymentMismatch("REFUNDER_ADDRESS is not the refund account this vault was deployed with.");
  if (!same(agent, deps.agentEvm)) throw new DeploymentMismatch("AGENT_MNEMONIC is not the agent account this vault was deployed with.");
  if (!same(shop, config.shop)) throw new DeploymentMismatch("SHOP_ADDRESS is not the shop this vault was deployed with.");
  if (!same(shopVault, config.vault)) throw new DeploymentMismatch("The shop does not name this vault as its refund vault.");
  if (chainId !== config.chainId) throw new DeploymentMismatch("CHAIN_ID is not the chain this vault's signed texts are bound to.");
  verified.add(key);
}

/** Forgets what was verified (tests). */
export function resetDeploymentChecks(): void {
  verified.clear();
}
