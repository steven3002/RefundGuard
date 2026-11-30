import { deriveUnifiedAccount, revokeAuthenticatorMsg } from "@qorechain/sdk";

import { promptMnemonic } from "../mnemonicPrompt.js";
import { accountSigner, readSecrets, type Network } from "../secretsFile.js";

/** Ends the agent key's link in one merchant-signed transaction. */
export async function revoke(net: Network, index: number): Promise<void> {
  const s = readSecrets();
  const merchant = await deriveUnifiedAccount(await promptMnemonic(), index);
  if (s.link && merchant.evm.toLowerCase() !== s.link.merchant.toLowerCase()) {
    throw new Error(`The mnemonic gives ${merchant.evm}, not the linked merchant ${s.link.merchant}. Nothing was signed.`);
  }
  const msg = revokeAuthenticatorMsg({ owner: merchant.cosmos, scheme: "ed25519", pubkey: Uint8Array.from(Buffer.from(s.agentKeyPublicHex, "hex")) });
  const tx = await accountSigner(merchant, net).signAndBroadcast([msg], "revoke refund agent");
  if (tx.code !== 0) throw new Error(`The chain refused the revocation (code ${tx.code}): ${tx.rawLog ?? ""}`);
  console.log(`Revoked the agent key: ${tx.transactionHash}`);
}
