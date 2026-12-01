import { randomBytes } from "node:crypto";

import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";

import { SECRETS_PATH, agentKeyFromSeed, readSecrets, secretsExist, writeSecrets } from "../secretsFile.js";

/**
 * Makes the agent's ed25519 key, the agent account and the refund float account, saves them and
 * prints only public values. It never replaces existing keys: on a file made before the float account
 * existed it only adds the float account.
 */
export async function init(): Promise<void> {
  if (secretsExist()) {
    const existing = readSecrets();
    if (existing.floatMnemonic) throw new Error(`${SECRETS_PATH} already exists; init never replaces an agent's keys.`);
    const floatMnemonic = generateMnemonic(256);
    const float = await deriveUnifiedAccount(floatMnemonic, 0);
    writeSecrets({ ...existing, version: 2, floatMnemonic, floatAccount: { evm: float.evm, cosmos: float.cosmos } });
    console.log(`Added the refund float account to ${SECRETS_PATH}; the agent's keys are unchanged.`);
    printPublic(existing.agentKeyPublicHex, existing.agentAccount, { evm: float.evm, cosmos: float.cosmos });
    return;
  }
  const agentKeySeedHex = randomBytes(32).toString("hex");
  const agentMnemonic = generateMnemonic(256);
  const floatMnemonic = generateMnemonic(256);
  const [agent, float] = await Promise.all([deriveUnifiedAccount(agentMnemonic, 0), deriveUnifiedAccount(floatMnemonic, 0)]);
  const agentKeyPublicHex = Buffer.from(agentKeyFromSeed(agentKeySeedHex).publicKey).toString("hex");
  writeSecrets({
    version: 2,
    createdAt: new Date().toISOString(),
    agentKeySeedHex,
    agentKeyPublicHex,
    agentMnemonic,
    agentAccount: { evm: agent.evm, cosmos: agent.cosmos },
    floatMnemonic,
    floatAccount: { evm: float.evm, cosmos: float.cosmos },
  });
  console.log(`Saved the agent's secrets to ${SECRETS_PATH} (readable only by you).`);
  printPublic(agentKeyPublicHex, { evm: agent.evm, cosmos: agent.cosmos }, { evm: float.evm, cosmos: float.cosmos });
}

function printPublic(keyHex: string, agent: { evm: string; cosmos: string }, float: { evm: string; cosmos: string }): void {
  console.log(`Agent key (ed25519):  0x${keyHex}`);
  console.log(`Agent account:        ${agent.evm}  (${agent.cosmos})`);
  console.log(`Refund float account: ${float.evm}  (${float.cosmos})`);
  console.log("Next: send both accounts a little QOR (the float account also holds the instant-refund float), then run `register`.");
  console.log(`Deploy the contracts with REFUNDGUARD_REFUNDER_ACCOUNT=${float.evm} and REFUNDGUARD_AGENT_ACCOUNT=${agent.evm}.`);
}
