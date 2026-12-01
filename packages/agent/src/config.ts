import { nativeAddress } from "bowline";

export type Hex20 = `0x${string}`;

export interface AgentConfig {
  /** The Cosmos chain id the agent signs for. */
  chainId: string;
  rest: string;
  rpc: string;
  evmRpc: string;
  shop: Hex20;
  vault: Hex20;
  /** The merchant's account: signs approvals and pauses, owns the reserve. */
  merchant: Hex20;
  merchantNative: string;
  /** The float account the agent key is linked to; instant refunds are paid from it. */
  refunder: Hex20;
  refunderNative: string;
  /** The linked ed25519 agent key's 32-byte seed, hex. */
  agentKeySeedHex: string;
  /** The agent account's mnemonic. */
  agentMnemonic: string;
  ai: { endpoint: string; key: string; model?: string };
  /** Orders older than this many days are outside the refund window. */
  refundWindowDays: number;
}

/** A missing or malformed setting. The message names the setting, never its value. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;

const TESTNET = {
  chainId: "qorechain-diana",
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
};

function required(env: Env, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new ConfigError(`The setting ${name} is missing.`);
  return v;
}

function address(env: Env, name: string): Hex20 {
  const v = required(env, name);
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new ConfigError(`The setting ${name} must be a 0x address.`);
  return v as Hex20;
}

function url(env: Env, name: string, fallback?: string): string {
  const v = env[name]?.trim() || fallback;
  if (!v) throw new ConfigError(`The setting ${name} is missing.`);
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
  } catch {
    throw new ConfigError(`The setting ${name} must be an http(s) URL.`);
  }
  return v.replace(/\/+$/, "");
}

/** Reads and validates the agent's settings from the environment. */
export function loadConfig(env: Env = process.env): AgentConfig {
  const seed = required(env, "AGENT_KEY_SEED").replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(seed)) throw new ConfigError("The setting AGENT_KEY_SEED must be 32 bytes of hex.");
  const mnemonic = required(env, "AGENT_MNEMONIC");
  if (mnemonic.split(/\s+/).length < 12) throw new ConfigError("The setting AGENT_MNEMONIC must be a BIP-39 mnemonic.");
  const merchant = address(env, "MERCHANT_ADDRESS");
  const refunder = address(env, "REFUNDER_ADDRESS");
  if (merchant.toLowerCase() === refunder.toLowerCase()) {
    throw new ConfigError("The settings MERCHANT_ADDRESS and REFUNDER_ADDRESS must be different accounts.");
  }
  const days = Number(env.REFUND_WINDOW_DAYS?.trim() || "30");
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new ConfigError("The setting REFUND_WINDOW_DAYS must be a whole number of days from 1 to 365.");
  }
  return {
    chainId: env.CHAIN_ID?.trim() || TESTNET.chainId,
    rest: url(env, "CHAIN_REST", TESTNET.rest),
    rpc: url(env, "CHAIN_RPC", TESTNET.rpc),
    evmRpc: url(env, "EVM_RPC", TESTNET.evmRpc),
    shop: address(env, "SHOP_ADDRESS"),
    vault: address(env, "VAULT_ADDRESS"),
    merchant,
    merchantNative: nativeAddress(merchant),
    refunder,
    refunderNative: nativeAddress(refunder),
    agentKeySeedHex: seed.toLowerCase(),
    agentMnemonic: mnemonic,
    ai: { endpoint: url(env, "AI_ENDPOINT"), key: required(env, "AI_KEY"), model: env.AI_MODEL?.trim() || undefined },
    refundWindowDays: days,
  };
}
