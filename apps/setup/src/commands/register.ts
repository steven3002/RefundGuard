import { buildRegisterPqcKeyMsg, fetchPqcStatus, isRegisteredPqcKey, signProofOfPossession } from "@qorechain/sdk";

import { accountSigner, agentAccountOf, readSecrets, type Network } from "../secretsFile.js";

/** Registers the agent account's ML-DSA-87 key with its proof of possession (once). */
export async function register(net: Network): Promise<void> {
  const account = await agentAccountOf(readSecrets());
  const status = await fetchPqcStatus({ rest: net.rest, address: account.cosmos });
  if (status.registered) {
    const mine = isRegisteredPqcKey(status, account.pqc.publicKey);
    if (mine === false) throw new Error("The agent account has a different ML-DSA-87 key registered.");
    console.log(`The agent account ${account.cosmos} already has its ML-DSA-87 key registered.`);
    return;
  }
  const proofOfPossession = signProofOfPossession({ chainId: net.chainId, account: account.cosmos, keypair: account.pqc });
  const msg = buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair: account.pqc, proofOfPossession });
  const tx = await accountSigner(account, net, { classical: true }).signAndBroadcast([msg], "register agent key");
  if (tx.code !== 0) throw new Error(`The chain refused the registration (code ${tx.code}): ${tx.rawLog ?? ""}`);
  console.log(`Registered the agent account's ML-DSA-87 key: ${tx.transactionHash}`);
}
