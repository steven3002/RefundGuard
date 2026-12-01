import { SECRETS_PATH, readSecrets, type Network } from "../secretsFile.js";

/**
 * Prints the settings to paste into the hosting provider's environment variables. Run it only in
 * your own terminal: two of the values are secrets.
 */
export async function env(net: Network): Promise<void> {
  const s = readSecrets();
  if (!s.link) throw new Error("Run `link` first: the settings include the vault and the merchant.");
  console.error(`# From ${SECRETS_PATH}. AGENT_KEY_SEED and AGENT_MNEMONIC are secrets: store them as sensitive values.`);
  console.error("# Add AI_ENDPOINT and AI_KEY (and AI_MODEL if wanted) from your AI provider.");
  const lines = {
    AGENT_KEY_SEED: s.agentKeySeedHex,
    AGENT_MNEMONIC: s.agentMnemonic,
    SHOP_ADDRESS: s.link.shop,
    VAULT_ADDRESS: s.link.vault,
    MERCHANT_ADDRESS: s.link.merchant,
    REFUNDER_ADDRESS: s.link.refunder,
    CHAIN_ID: net.chainId,
    CHAIN_REST: net.rest,
    CHAIN_RPC: net.rpc,
    EVM_RPC: net.evmRpc,
  };
  for (const [name, value] of Object.entries(lines)) console.log(`${name}=${value}`);
}
