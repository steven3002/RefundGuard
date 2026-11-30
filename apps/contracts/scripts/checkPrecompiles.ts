/**
 * Calls the live pqcKeyStatus (0x…0a02) and pqcVerify (0x…0a01) precompiles with plain eth_calls,
 * never with a state override (which makes them answer empty data). An empty answer means the
 * precompile is inactive and the vault would refuse every signed text.
 *
 *   pnpm check:precompiles [address]
 */
import { qorechainTestnet } from "@qorechain/evm";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, http, keccak256, toHex, type Hex } from "viem";

const ABI = [
  {
    type: "function",
    name: "pqcKeyStatus",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "registered", type: "bool" },
      { name: "algorithmId", type: "uint8" },
      { name: "pubkey", type: "bytes" },
      { name: "possessionProven", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "pqcVerify",
    stateMutability: "view",
    inputs: [
      { name: "pubkey", type: "bytes" },
      { name: "signature", type: "bytes" },
      { name: "message", type: "bytes" },
    ],
    outputs: [{ name: "valid", type: "bool" }],
  },
] as const;

const KEY_STATUS = "0x0000000000000000000000000000000000000a02";
const VERIFY = "0x0000000000000000000000000000000000000a01";

async function subject(): Promise<Hex> {
  const arg = process.argv[2];
  if (arg) return arg as Hex;
  const mnemonic = process.env.QORE_MNEMONIC?.trim();
  if (!mnemonic) throw new Error("Pass an address, or set QORE_MNEMONIC in .env to check the merchant's account.");
  return (await deriveUnifiedAccount(mnemonic, 0)).evm as Hex;
}

async function main() {
  const client = createPublicClient({ chain: qorechainTestnet, transport: http() });
  const address = await subject();

  const statusData = await client.call({ to: KEY_STATUS, data: encodeFunctionData({ abi: ABI, functionName: "pqcKeyStatus", args: [address] }) });
  if (!statusData.data || statusData.data === "0x") throw new Error("pqcKeyStatus answered empty data: the precompile is inactive.");
  const [registered, algorithmId, pubkey, possessionProven] = decodeFunctionResult({ abi: ABI, functionName: "pqcKeyStatus", data: statusData.data });
  console.log(`pqcKeyStatus(${address}): registered=${registered} algorithmId=${algorithmId} pubkey=${(pubkey.length - 2) / 2} bytes keccak256=${keccak256(pubkey)} possessionProven=${possessionProven}`);

  const verifyData = await client.call({
    to: VERIFY,
    data: encodeFunctionData({ abi: ABI, functionName: "pqcVerify", args: [registered ? pubkey : toHex(new Uint8Array(2592)), "0x01", toHex("refundguard-v1|check")] }),
  });
  if (!verifyData.data || verifyData.data === "0x") throw new Error("pqcVerify answered empty data: the precompile is inactive.");
  console.log(`pqcVerify(key, 1-byte signature, text) = ${decodeFunctionResult({ abi: ABI, functionName: "pqcVerify", data: verifyData.data })} (expected false)`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
