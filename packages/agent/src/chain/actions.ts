import { StargateClient } from "@cosmjs/stargate";
import { ed25519 } from "@noble/curves/ed25519.js";
import { EthNativeSigner, deriveUnifiedAccount, type AuthenticatorWallet, type UnifiedAccount } from "@qorechain/sdk";
import { ensureWindow, executeAsAgent, type AgentTxSigner, type ExecuteAsAgentResult } from "bowline/agent";
import { createWalletClient, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import type { AgentConfig } from "../config.js";
import { assertDeployment } from "./deployment.js";
import { VAULT_ABI, chainOf, publicClientOf, WEI_PER_UQOR } from "./orders.js";

/** The agent account's window: the vault only, 300 transactions of up to 0.12 QOR in fees, renewed early. */
export const AGENT_WINDOW = {
  blocks: 17_280,
  maxTxs: 300,
  maxValueUqor: 300n * 120_000n,
  thresholds: { minBlocks: 600, minTxs: 3, minValueUqor: 1_000_000n },
};

const accounts = new Map<string, Promise<UnifiedAccount>>();
function agentAccount(config: AgentConfig): Promise<UnifiedAccount> {
  let a = accounts.get(config.agentMnemonic);
  if (!a) {
    a = deriveUnifiedAccount(config.agentMnemonic, 0);
    accounts.set(config.agentMnemonic, a);
  }
  return a;
}

/** The agent account's two address forms, derived once per instance. */
export async function agentAddresses(config: AgentConfig): Promise<{ evm: string; cosmos: string }> {
  const a = await agentAccount(config);
  return { evm: a.evm, cosmos: a.cosmos };
}

/** Checks once per instance that the settings describe the deployed contracts (see {@link assertDeployment}). */
export async function ensureDeployment(config: AgentConfig): Promise<void> {
  await assertDeployment(config, { client: publicClientOf(config), agentEvm: (await agentAddresses(config)).evm });
}

export function agentKey(config: AgentConfig): AuthenticatorWallet & { publicKey: Uint8Array } {
  const seed = Uint8Array.from(Buffer.from(config.agentKeySeedHex, "hex"));
  return { publicKey: ed25519.getPublicKey(seed), signMessage: async (m: Uint8Array) => ({ signature: ed25519.sign(m, seed) }) };
}

/** The agent account as a hybrid-signing native-lane signer that pays its own fees. */
export async function relayer(config: AgentConfig, gas = 400_000): Promise<AgentTxSigner> {
  const account = await agentAccount(config);
  const signer = new EthNativeSigner(account, { signMode: "hybrid", rest: config.rest });
  return {
    address: account.cosmos,
    async signAndBroadcast(messages, memo) {
      const res = await fetch(`${config.rest}/cosmos/auth/v1beta1/accounts/${account.cosmos}`);
      if (!res.ok) throw new Error(`Could not read the agent account (HTTP ${res.status}).`);
      const body = (await res.json()) as { account?: Record<string, unknown> };
      const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
      const transport = await StargateClient.connect(config.rpc);
      try {
        return await signer.signAndBroadcast(transport, {
          chainId: config.chainId,
          accountNumber: BigInt(acc.account_number ?? "0"),
          sequence: BigInt(acc.sequence ?? "0"),
          messages: messages as Parameters<EthNativeSigner["signAndBroadcast"]>[1]["messages"],
          memo,
          fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.15)) }], gas: String(gas) },
        });
      } finally {
        transport.disconnect();
      }
    },
  };
}

/** Native-lane gas for a relayed refund: a value-carrying execution used just over 400,000 on testnet. */
export const REFUND_RELAY_GAS = 700_000;

/** An instant refund: the linked agent key calls `refund(orderId)` from the float account with the amount as value. */
export async function refundAsAgent(config: AgentConfig, orderId: number, amountWei: bigint): Promise<ExecuteAsAgentResult> {
  if (amountWei % WEI_PER_UQOR !== 0n) throw new Error("The refund amount is not a whole number of uqor.");
  return executeAsAgent({
    rest: config.rest,
    chainId: config.chainId,
    owner: config.refunderNative,
    agentKey: agentKey(config),
    relayer: await relayer(config, REFUND_RELAY_GAS),
    to: config.vault,
    valueWei: amountWei,
    data: encodeFunctionData({ abi: VAULT_ABI, functionName: "refund", args: [BigInt(orderId)] }),
    gasLimit: 200_000,
    memo: "refund",
  });
}

type VaultWrite = "requestApproval" | "refundApproved" | "setPaused" | "recordDecision";

/** The agent account's own call to the vault, inside its scoped window (renewed first when needed). */
export async function agentCall(config: AgentConfig, functionName: VaultWrite, args: readonly unknown[]): Promise<{ txHash: Hex; success: boolean }> {
  const account = await agentAccount(config);
  await ensureWindow({ rest: config.rest, account: await relayer(config), allowedTargets: [config.vault], ...AGENT_WINDOW, memo: "renew refund agent window" });
  const client = publicClientOf(config);
  const evmAccount = privateKeyToAccount(account.privateKey as Hex);
  const wallet = createWalletClient({ account: evmAccount, chain: chainOf(config), transport: http(config.evmRpc) });
  const data = encodeFunctionData({ abi: VAULT_ABI, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
  const estimate = await client.estimateGas({ account: evmAccount, to: config.vault, data });
  const txHash = await wallet.sendTransaction({ to: config.vault, data, gas: (estimate * 13n) / 10n });
  const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
  return { txHash, success: receipt.status === "success" };
}
