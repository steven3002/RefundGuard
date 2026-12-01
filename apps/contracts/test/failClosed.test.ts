import { describe, it } from "node:test";

import { PQC_KEY_STATUS_ADDRESS, PQC_VERIFY_ADDRESS, installPqcMocks, setMockKeyStatus } from "bowline/testing";
import { artifacts, network } from "hardhat";
import { parseEther, toHex } from "viem";

const CHAIN = "qorechain-diana";
const SIG = toHex(new Uint8Array(4627).fill(1));

// With no code at a precompile address a call returns success and empty data; the vault must still refuse.
describe("RefundVault fails closed", async () => {
  async function deploy(install: { installVerify: boolean; installKeyStatus: boolean } | null) {
    const { viem, provider } = await network.create();
    if (install) await installPqcMocks({ provider, artifacts, ...install });
    const [merchant, agent, customer, , refunder] = await viem.getWalletClients();
    const shop = await viem.deployContract("Shop", [merchant.account.address]);
    const vault = await viem.deployContract("RefundVault", [merchant.account.address, refunder.account.address, agent.account.address, shop.address, CHAIN]);
    await shop.write.setVault([vault.address]);
    await shop.write.setItem([1n, parseEther("8"), true]);
    await shop.write.buy([1n], { value: parseEther("8"), account: customer.account });
    await vault.write.deposit({ value: parseEther("10") });
    const expiry = (await (await viem.getPublicClient()).getBlock()).timestamp + 3600n;
    return { viem, vault, agent, expiry };
  }

  it("refuses an approval when pqcKeyStatus is inactive", async () => {
    const { viem, vault, agent, expiry } = await deploy(null);
    await viem.assertions.revertWithCustomErrorWithArgs(
      vault.write.refundApproved([1n, parseEther("8"), 1n, expiry, SIG], { account: agent.account }),
      vault,
      "PrecompileInactive",
      [PQC_KEY_STATUS_ADDRESS],
    );
  });

  it("refuses a relayed pause when pqcKeyStatus is inactive", async () => {
    const { viem, vault, agent, expiry } = await deploy(null);
    await viem.assertions.revertWithCustomError(
      vault.write.setPaused([true, 1n, expiry, SIG], { account: agent.account }),
      vault,
      "PrecompileInactive",
    );
  });

  it("refuses an approval when pqcVerify is inactive", async () => {
    const { viem, vault, agent, expiry } = await deploy({ installVerify: false, installKeyStatus: true });
    const [merchant] = await viem.getWalletClients();
    await setMockKeyStatus({
      walletClient: merchant,
      account: merchant.account.address,
      registered: true,
      algorithmId: 1,
      pubkey: toHex(new Uint8Array(2592).fill(2)),
      possessionProven: true,
    });
    await viem.assertions.revertWithCustomErrorWithArgs(
      vault.write.refundApproved([1n, parseEther("8"), 1n, expiry, SIG], { account: agent.account }),
      vault,
      "PrecompileInactive",
      [PQC_VERIFY_ADDRESS],
    );
  });
});
