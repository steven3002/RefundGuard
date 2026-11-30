import { randomBytes } from "node:crypto";

import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";

import { SECRETS_PATH, agentKeyFromSeed, secretsExist, writeSecrets } from "../secretsFile.js";

/** Makes the agent's ed25519 key and the agent account, saves them and prints only public values. */
export async function init(): Promise<void> {
  if (secretsExist()) throw new Error(`${SECRETS_PATH} already exists; init never replaces an agent's keys.`);
  const agentKeySeedHex = randomBytes(32).toString("hex");
  const agentMnemonic = generateMnemonic(256);
  const account = await deriveUnifiedAccount(agentMnemonic, 0);
  const agentKeyPublicHex = Buffer.from(agentKeyFromSeed(agentKeySeedHex).publicKey).toString("hex");
  writeSecrets({
    version: 1,
    createdAt: new Date().toISOString(),
    agentKeySeedHex,
    agentKeyPublicHex,
    agentMnemonic,
    agentAccount: { evm: account.evm, cosmos: account.cosmos },
  });
  console.log(`Saved the agent's secrets to ${SECRETS_PATH} (readable only by you).`);
  console.log(`Agent key (ed25519):  0x${agentKeyPublicHex}`);
  console.log(`Agent account:        ${account.evm}  (${account.cosmos})`);
  console.log("Next: send the agent account a little QOR, then run `register`.");
  console.log(`Deploy the contracts with REFUNDGUARD_AGENT_ACCOUNT=${account.evm}.`);
}
