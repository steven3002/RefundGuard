import { deriveUnifiedAccount, revokeAuthenticatorMsg } from "@qorechain/sdk";

import { promptMnemonic } from "../mnemonicPrompt.js";
import { accountSigner, floatAccountOf, readSecrets, type Network } from "../secretsFile.js";

/**
 * Ends the agent key's link in one transaction. By default the float account signs it, from the secrets
 * file. `--account merchant` is for a link made on the merchant's own account before the float account
 * existed: it asks for that mnemonic.
 */
export async function revoke(net: Network, opts: { account: "float" | "merchant"; index: number }): Promise<void> {
  const s = readSecrets();
  const owner =
    opts.account === "float" ? await floatAccountOf(s) : await deriveUnifiedAccount(await promptMnemonic(), opts.index);
  const pubkey = Uint8Array.from(Buffer.from(s.agentKeyPublicHex, "hex"));
  const tx = await accountSigner(owner, net).signAndBroadcast([revokeAuthenticatorMsg({ owner: owner.cosmos, scheme: "ed25519", pubkey })], "revoke refund agent");
  if (tx.code !== 0) throw new Error(`The chain refused the revocation (code ${tx.code}): ${tx.rawLog ?? ""}`);
  console.log(`Revoked the agent key on ${owner.evm}: ${tx.transactionHash}`);
}
