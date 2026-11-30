import { checkInstruction, type ChainVerifier } from "bowline/agent";
import { toHex, type Hex } from "viem";

import type { AgentConfig } from "../config.js";
import { APP, type SignedText } from "../session.js";
import { agentCall } from "./actions.js";
import { VAULT_ABI, publicClientOf, readOrder } from "./orders.js";

/** A signed instruction the backend will not relay; the message is plain English. */
export class InstructionRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstructionRefused";
  }
}

const UINT = /^\d{1,78}$/;

async function checked(config: AgentConfig, signed: SignedText, action: "approve" | "pause", verify?: ChainVerifier): Promise<string[]> {
  try {
    const { fields } = await checkInstruction({
      rest: config.rest,
      chainId: config.chainId,
      signer: config.merchantNative,
      text: signed.text,
      signature: signed.signature,
      app: APP,
      action,
      verify,
    });
    if (fields[0] !== config.vault.toLowerCase()) throw new InstructionRefused("The signed text is for another vault.");
    return fields;
  } catch (err) {
    if (err instanceof InstructionRefused) throw err;
    throw new InstructionRefused(`The shop owner's signature was not accepted: ${err instanceof Error ? err.message : "unknown error"}`);
  }
}

function pqSignatureHex(signed: SignedText): Hex {
  const b64 = signed.signature.pq?.signature;
  if (!b64) throw new InstructionRefused("The signature has no post-quantum part.");
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length !== 4627) throw new InstructionRefused("The post-quantum signature is not 4,627 bytes.");
  return toHex(bytes);
}

async function assertNonceUnused(config: AgentConfig, nonce: bigint): Promise<void> {
  const used = await publicClientOf(config).readContract({ address: config.vault, abi: VAULT_ABI, functionName: "usedNonce", args: [nonce] });
  if (used) throw new InstructionRefused("This signed text has already been used.");
}

/** Relays the merchant's signed approval: `approve|9800|<vault>|<orderId>|<amount>|<payer>|<nonce>|<expiry>`. */
export async function relayApproval(config: AgentConfig, signed: SignedText, verify?: ChainVerifier) {
  const fields = await checked(config, signed, "approve", verify);
  if (fields.length !== 6 || ![1, 2, 4, 5].every((i) => UINT.test(fields[i]))) throw new InstructionRefused("The approval text is malformed.");
  const [, orderId, amount, payer, nonce, expiry] = fields;
  const order = await readOrder(config, BigInt(orderId));
  if (order.payer.toLowerCase() !== payer) throw new InstructionRefused("The approval names someone other than the order's payer.");
  if (BigInt(amount) === 0n || BigInt(amount) > order.amountWei - order.refundedWei) throw new InstructionRefused("The approved amount is more than is left to refund.");
  await assertNonceUnused(config, BigInt(nonce));
  const sig = pqSignatureHex(signed);
  return agentCall(config, "refundApproved", [BigInt(orderId), BigInt(amount), BigInt(nonce), BigInt(expiry), sig]);
}

/** Relays the merchant's signed pause or resume: `pause|9800|<vault>|<1 or 0>|<nonce>|<expiry>`. */
export async function relayPause(config: AgentConfig, signed: SignedText, verify?: ChainVerifier) {
  const fields = await checked(config, signed, "pause", verify);
  if (fields.length !== 4 || !["1", "0"].includes(fields[1]) || !UINT.test(fields[2]) || !UINT.test(fields[3])) {
    throw new InstructionRefused("The pause text is malformed.");
  }
  const [, paused, nonce, expiry] = fields;
  await assertNonceUnused(config, BigInt(nonce));
  const sig = pqSignatureHex(signed);
  return { paused: paused === "1", ...(await agentCall(config, "setPaused", [paused === "1", BigInt(nonce), BigInt(expiry), sig])) };
}
