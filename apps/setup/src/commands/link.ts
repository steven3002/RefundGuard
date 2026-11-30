import { deriveUnifiedAccount } from "@qorechain/sdk";
import { keyStatus, nativeAddress } from "bowline";
import { MAX_LINK_TTL_SECONDS, formatQor, linkAgent } from "bowline/agent";
import { createPublicClient, getAddress, http, keccak256, parseUnits, toFunctionSelector, toHex, type Address } from "viem";

import { promptMnemonic } from "../mnemonicPrompt.js";
import { accountSigner, agentKeyFromSeed, readSecrets, writeSecrets, type Network } from "../secretsFile.js";

const VAULT_ABI = [
  { type: "function", name: "merchant", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "agentAccount", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "shop", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export interface LinkOptions {
  vault: string;
  index: number;
  perRefundQor: string;
  perDayQor: string;
  days: number;
}

/**
 * Links the agent key to the merchant's account in one merchant-signed transaction: permission
 * `evm`, a rule allowing only `RefundVault.refund` with per-refund and per-day caps in uqor.
 * Refuses unless the mnemonic gives the vault's merchant and the ML-DSA-87 key registered on chain.
 */
export async function link(net: Network, opts: LinkOptions): Promise<void> {
  const secrets = readSecrets();
  const vault = getAddress(opts.vault);
  const client = createPublicClient({ transport: http(net.evmRpc) });
  const [vaultMerchant, vaultAgent, shop] = await Promise.all(
    (["merchant", "agentAccount", "shop"] as const).map((fn) => client.readContract({ address: vault, abi: VAULT_ABI, functionName: fn })),
  );
  if (getAddress(vaultAgent) !== getAddress(secrets.agentAccount.evm)) {
    throw new Error(`The vault's agent account is ${vaultAgent}, not this tool's agent account ${secrets.agentAccount.evm}.`);
  }

  const merchant = await deriveUnifiedAccount(await promptMnemonic(), opts.index);
  console.log(`Derived merchant account: ${merchant.evm}  (${merchant.cosmos})`);
  console.log(`Derived ML-DSA-87 key:    keccak256 ${keccak256(toHex(merchant.pqc.publicKey))}`);
  if (getAddress(merchant.evm) !== getAddress(vaultMerchant)) {
    throw new Error(`The mnemonic gives ${merchant.evm}, but the vault's merchant is ${vaultMerchant}. Nothing was signed.`);
  }
  const onChain = await keyStatus(client, merchant.evm as Address);
  console.log(`Registered on chain:      ${onChain.registered ? `keccak256 ${keccak256(onChain.pubkey)}` : "none"}, possession proven: ${onChain.possessionProven}`);
  if (!onChain.registered || onChain.pubkey.toLowerCase() !== toHex(merchant.pqc.publicKey).toLowerCase() || !onChain.possessionProven) {
    throw new Error("The merchant's registered ML-DSA-87 key is missing, unproven or not this mnemonic's key. Nothing was signed.");
  }

  const perTxUqor = parseUnits(opts.perRefundQor, 6);
  const dailyUqor = parseUnits(opts.perDayQor, 6);
  const ttl = Math.min(opts.days * 86_400, MAX_LINK_TTL_SECONDS - 600);
  const result = await linkAgent({
    rest: net.rest,
    chainId: net.chainId,
    owner: accountSigner(merchant, net),
    agentKey: agentKeyFromSeed(secrets.agentKeySeedHex),
    contract: vault,
    selectors: [toFunctionSelector("refund(uint256)")],
    perTxUqor,
    dailyUqor,
    expiryUnix: Math.floor(Date.now() / 1000) + ttl,
    label: "refundguard-agent",
    memo: "link refund agent",
  });
  writeSecrets({
    ...secrets,
    link: {
      merchant: merchant.evm,
      merchantNative: nativeAddress(merchant.evm),
      shop,
      vault,
      txHash: result.txHash,
      expiryUnix: result.expiryUnix.toString(),
      perTxUqor: perTxUqor.toString(),
      dailyUqor: dailyUqor.toString(),
    },
  });
  console.log(`Linked: ${result.txHash}`);
  console.log(`Rule: ${result.allowedEvmCalls.join(", ")}; ${formatQor(perTxUqor)} per refund, ${formatQor(dailyUqor)} per UTC day`);
  console.log(`Expires: ${new Date(Number(result.expiryUnix) * 1000).toISOString()}. Re-link before then.`);
}
