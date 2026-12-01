/**
 * Writes the Shop and RefundVault ABIs, their testnet addresses, the merchant and agent accounts the
 * vault was deployed with, and the deploy block into apps/web/src/chain/generated/contracts.ts.
 * Run after `pnpm deploy` and `pnpm build`. Without a deployment it writes the ABIs with zero
 * addresses, so the web app still builds.
 *
 *   pnpm export:abi
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The Ignition deployment id `pnpm run deploy` uses (the first deployment, `chain-9800`, is kept as history). */
const deployment = join(root, "ignition/deployments/refundguard-v2");
const out = join(root, "../web/src/chain/generated/contracts.ts");
const ZERO = "0x0000000000000000000000000000000000000000";

function abiOf(path: string): unknown[] {
  return JSON.parse(readFileSync(join(root, "artifacts/contracts", path), "utf8")).abi;
}

interface JournalLine {
  type?: string;
  futureId?: string;
  constructorArgs?: unknown[];
  receipt?: { blockNumber?: number };
}

function readDeployment() {
  if (!existsSync(join(deployment, "deployed_addresses.json"))) return null;
  const addresses = JSON.parse(readFileSync(join(deployment, "deployed_addresses.json"), "utf8")) as Record<string, string>;
  const journal = readFileSync(join(deployment, "journal.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as JournalLine);
  const vaultInit = journal.find((l) => l.futureId === "RefundGuardModule#RefundVault" && Array.isArray(l.constructorArgs));
  const shopConfirm = journal.find((l) => l.futureId === "RefundGuardModule#Shop" && l.type === "TRANSACTION_CONFIRM");
  const [merchant, refunder, agentAccount] = (vaultInit?.constructorArgs ?? []) as string[];
  const deployBlock = shopConfirm?.receipt?.blockNumber;
  if (!merchant || !refunder || !agentAccount || deployBlock === undefined) throw new Error("The deployment journal is incomplete; finish the deploy first.");
  return {
    shop: addresses["RefundGuardModule#Shop"],
    vault: addresses["RefundGuardModule#RefundVault"],
    merchant,
    refunder,
    agentAccount,
    deployBlock,
  };
}

const d = readDeployment();
if (!d) console.warn("No testnet deployment found: writing zero addresses.");
const value = (v: unknown) => JSON.stringify(v, null, 2);

const source = `// Written by apps/contracts/scripts/exportAbi.ts from the testnet deployment. Do not edit.

export const EVM_CHAIN_ID = 9800;
export const SHOP_ADDRESS = "${d?.shop ?? ZERO}" as const;
export const VAULT_ADDRESS = "${d?.vault ?? ZERO}" as const;
export const MERCHANT_ADDRESS = "${d?.merchant ?? ZERO}" as const;
export const REFUNDER_ADDRESS = "${d?.refunder ?? ZERO}" as const;
export const AGENT_ACCOUNT = "${d?.agentAccount ?? ZERO}" as const;
export const DEPLOY_BLOCK = ${d?.deployBlock ?? 0}n;

export const shopAbi = ${value(abiOf("shop/Shop.sol/Shop.json"))} as const;

export const vaultAbi = ${value(abiOf("refunds/RefundVault.sol/RefundVault.json"))} as const;
`;

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, source);
console.log(`wrote ${out}`);
if (d) console.log(`shop ${d.shop}, vault ${d.vault}, merchant ${d.merchant}, float account ${d.refunder}, agent account ${d.agentAccount}, deploy block ${d.deployBlock}`);
