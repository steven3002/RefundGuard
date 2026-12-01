import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { StargateClient } from "@cosmjs/stargate";
import { ed25519 } from "@noble/curves/ed25519.js";
import { EthNativeSigner, deriveUnifiedAccount, type AuthenticatorWallet, type UnifiedAccount } from "@qorechain/sdk";
import type { AgentTxSigner } from "bowline/agent";

export interface Network {
  chainId: string;
  rest: string;
  rpc: string;
  evmRpc: string;
}

/** Public values recorded by `link`, reused by `window`, `status`, `env` and `revoke`. */
export interface LinkRecord {
  merchant: string;
  merchantNative: string;
  /** The float account the agent key is linked to. */
  refunder: string;
  refunderNative: string;
  shop: string;
  vault: string;
  txHash: string;
  expiryUnix: string;
  perTxUqor: string;
  dailyUqor: string;
}

export interface Secrets {
  version: 1 | 2;
  createdAt: string;
  /** The linked ed25519 agent key's 32-byte seed, hex. Secret. */
  agentKeySeedHex: string;
  agentKeyPublicHex: string;
  /** The agent account's mnemonic. Secret. */
  agentMnemonic: string;
  agentAccount: { evm: string; cosmos: string };
  /**
   * The refund float account's mnemonic (version 2). The agent key is linked to this account, which
   * holds only the instant-refund float, so a stolen agent key cannot reach the merchant's own funds.
   * Secret.
   */
  floatMnemonic?: string;
  floatAccount?: { evm: string; cosmos: string };
  link?: LinkRecord;
}

/** The secrets file: outside the repository, in a folder only the user can open. */
export const SECRETS_PATH = process.env.REFUNDGUARD_SECRETS ?? join(homedir(), ".refundguard", "agent-secrets.json");

export function secretsExist(): boolean {
  return existsSync(SECRETS_PATH);
}

export function readSecrets(): Secrets {
  if (!secretsExist()) throw new Error(`No agent secrets at ${SECRETS_PATH}. Run \`init\` first.`);
  const mode = statSync(SECRETS_PATH).mode & 0o777;
  if (mode & 0o077) throw new Error(`${SECRETS_PATH} is readable by other users (mode ${mode.toString(8)}); run chmod 600 on it.`);
  return JSON.parse(readFileSync(SECRETS_PATH, "utf8")) as Secrets;
}

/** Writes the file with mode 600 in a folder with mode 700. */
export function writeSecrets(secrets: Secrets): void {
  const dir = dirname(SECRETS_PATH);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(SECRETS_PATH, JSON.stringify(secrets, null, 2) + "\n", { mode: 0o600 });
  chmodSync(SECRETS_PATH, 0o600);
}

/** The agent's ed25519 key as the signer shape the SDK and Bowline take. */
export function agentKeyFromSeed(seedHex: string): AuthenticatorWallet & { publicKey: Uint8Array } {
  const seed = Uint8Array.from(Buffer.from(seedHex, "hex"));
  return {
    publicKey: ed25519.getPublicKey(seed),
    signMessage: async (message: Uint8Array) => ({ signature: ed25519.sign(message, seed) }),
  };
}

async function accountSequence(rest: string, address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} does not exist on chain yet: send it some QOR first.`);
  if (!res.ok) throw new Error(`Could not read account ${address} (HTTP ${res.status}).`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

/** A hybrid-signing account signer; `classical` only for the account's own key registration. */
export function accountSigner(account: UnifiedAccount, net: Network, opts: { gas?: number; classical?: boolean } = {}): AgentTxSigner {
  const gas = opts.gas ?? 800_000;
  const signer = new EthNativeSigner(account, { signMode: opts.classical ? "classical" : "hybrid", rest: net.rest });
  return {
    address: account.cosmos,
    async signAndBroadcast(messages, memo) {
      const { accountNumber, sequence } = await accountSequence(net.rest, account.cosmos);
      const transport = await StargateClient.connect(net.rpc);
      try {
        return await signer.signAndBroadcast(transport, {
          chainId: net.chainId,
          accountNumber,
          sequence,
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

export async function agentAccountOf(secrets: Secrets): Promise<UnifiedAccount> {
  return deriveUnifiedAccount(secrets.agentMnemonic, 0);
}

export async function floatAccountOf(secrets: Secrets): Promise<UnifiedAccount> {
  if (!secrets.floatMnemonic) throw new Error("This secrets file has no refund float account. Run `init` to add one.");
  return deriveUnifiedAccount(secrets.floatMnemonic, 0);
}
