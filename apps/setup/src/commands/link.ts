import { keyStatus, nativeAddress } from "bowline";
import { MAX_LINK_TTL_SECONDS, formatQor, linkAgent } from "bowline/agent";
import { createPublicClient, getAddress, http, keccak256, parseUnits, toFunctionSelector, toHex, type Address } from "viem";

import { accountSigner, agentKeyFromSeed, floatAccountOf, readSecrets, writeSecrets, type Network } from "../secretsFile.js";

const VAULT_ABI = [
  { type: "function", name: "merchant", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "refunder", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "agentAccount", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "shop", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export interface LinkOptions {
  vault: string;
  perRefundQor: string;
  perDayQor: string;
  days: number;
}

/**
 * Links the agent key to the refund float account in one transaction signed by that account: permission
 * `evm`, a rule allowing only `RefundVault.refund` with per-refund and per-day caps in uqor. Refuses
 * unless the vault names this tool's float and agent accounts and the float account's ML-DSA-87 key on
 * chain is the one derived here. The merchant's own mnemonic is never needed.
 *
 * The rule limits calls with data, not plain value transfers: a linked key can send its account's QOR
 * anywhere up to the caps. Keep only a small float on the account.
 */
export async function link(net: Network, opts: LinkOptions): Promise<void> {
  const secrets = readSecrets();
  const vault = getAddress(opts.vault);
  const float = await floatAccountOf(secrets);
  const client = createPublicClient({ transport: http(net.evmRpc) });
  const [merchant, refunder, agentAccount, shop] = await Promise.all(
    (["merchant", "refunder", "agentAccount", "shop"] as const).map((fn) => client.readContract({ address: vault, abi: VAULT_ABI, functionName: fn })),
  );
  if (getAddress(agentAccount) !== getAddress(secrets.agentAccount.evm)) {
    throw new Error(`The vault's agent account is ${agentAccount}, not this tool's agent account ${secrets.agentAccount.evm}.`);
  }
  console.log(`Float account (from the secrets file): ${float.evm}  (${float.cosmos})`);
  console.log(`Derived ML-DSA-87 key:                 keccak256 ${keccak256(toHex(float.pqc.publicKey))}`);
  if (getAddress(float.evm) !== getAddress(refunder)) {
    throw new Error(`The float account is ${float.evm}, but the vault's refunder is ${refunder}. Nothing was signed.`);
  }
  const onChain = await keyStatus(client, float.evm as Address);
  console.log(`Registered on chain:                   ${onChain.registered ? `keccak256 ${keccak256(onChain.pubkey)}` : "none"}, possession proven: ${onChain.possessionProven}`);
  if (!onChain.registered || onChain.pubkey.toLowerCase() !== toHex(float.pqc.publicKey).toLowerCase() || !onChain.possessionProven) {
    throw new Error("The float account's registered ML-DSA-87 key is missing, unproven or not the one derived here. Run `register`. Nothing was signed.");
  }

  const perTxUqor = parseUnits(opts.perRefundQor, 6);
  const dailyUqor = parseUnits(opts.perDayQor, 6);
  const ttl = Math.min(opts.days * 86_400, MAX_LINK_TTL_SECONDS - 600);
  const result = await linkAgent({
    rest: net.rest,
    chainId: net.chainId,
    owner: accountSigner(float, net),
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
      merchant,
      merchantNative: nativeAddress(merchant),
      refunder: float.evm,
      refunderNative: float.cosmos,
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
  console.log("Fund the float account with what you are willing to have refunded in a day: the agent key can spend its balance.");
}
