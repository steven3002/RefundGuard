import { buildRegisterPqcKeyMsg, fetchPqcStatus, isRegisteredPqcKey, signProofOfPossession, type UnifiedAccount } from "@qorechain/sdk";

import { accountSigner, agentAccountOf, floatAccountOf, readSecrets, type Network } from "../secretsFile.js";

async function registerOne(label: string, account: UnifiedAccount, net: Network): Promise<void> {
  const status = await fetchPqcStatus({ rest: net.rest, address: account.cosmos });
  if (status.registered) {
    if (isRegisteredPqcKey(status, account.pqc.publicKey) === false) throw new Error(`The ${label} has a different ML-DSA-87 key registered.`);
    console.log(`The ${label} ${account.cosmos} already has its ML-DSA-87 key registered.`);
    return;
  }
  const proofOfPossession = signProofOfPossession({ chainId: net.chainId, account: account.cosmos, keypair: account.pqc });
  const msg = buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair: account.pqc, proofOfPossession });
  const tx = await accountSigner(account, net, { classical: true }).signAndBroadcast([msg], `register ${label} key`);
  if (tx.code !== 0) throw new Error(`The chain refused the registration (code ${tx.code}): ${tx.rawLog ?? ""}`);
  console.log(`Registered the ${label}'s ML-DSA-87 key: ${tx.transactionHash}`);
}

/** Registers the ML-DSA-87 keys of the agent account and the refund float account, each with a proof of possession. */
export async function register(net: Network): Promise<void> {
  const secrets = readSecrets();
  await registerOne("agent account", await agentAccountOf(secrets), net);
  await registerOne("refund float account", await floatAccountOf(secrets), net);
}
