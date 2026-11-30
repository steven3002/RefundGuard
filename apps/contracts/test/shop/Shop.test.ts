import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther } from "viem";

const PRICE = parseEther("2");

describe("Shop", async () => {
  const { viem } = await network.create();
  const [merchant, vault, customer, other] = await viem.getWalletClients();

  async function deployShop() {
    const shop = await viem.deployContract("Shop", [merchant.account.address]);
    await shop.write.setItem([1n, PRICE, true]);
    await shop.write.setVault([vault.account.address]);
    return shop;
  }

  it("records the order and forwards exactly the price to the merchant", async () => {
    const shop = await deployShop();
    const tx = shop.write.buy([1n], { value: PRICE, account: customer.account });
    await viem.assertions.balancesHaveChanged(tx, [
      { address: merchant.account.address, amount: PRICE },
      { address: customer.account.address, amount: -PRICE },
    ]);
    const order = await shop.read.order([1n]);
    assert.equal(order.payer.toLowerCase(), customer.account.address.toLowerCase());
    assert.equal(order.itemId, 1n);
    assert.equal(order.amount, PRICE);
    assert.equal(order.refunded, 0n);
    assert.ok(order.paidAt > 0n);
    assert.equal(await shop.read.refundable([1n]), PRICE);
    assert.deepEqual(await shop.read.ordersOf([customer.account.address]), [1n]);
    assert.deepEqual(await shop.read.ordersOf([other.account.address]), []);
  });

  it("emits Ordered", async () => {
    const shop = await deployShop();
    await viem.assertions.emitWithArgs(
      shop.write.buy([1n], { value: PRICE, account: customer.account }),
      shop,
      "Ordered",
      [1n, customer.account.address, 1n, PRICE],
    );
  });

  it("refuses a payment that is not exactly the price", async () => {
    const shop = await deployShop();
    await viem.assertions.revertWithCustomErrorWithArgs(
      shop.write.buy([1n], { value: PRICE - 1n, account: customer.account }),
      shop,
      "WrongPayment",
      [PRICE, PRICE - 1n],
    );
    await viem.assertions.revertWithCustomError(
      shop.write.buy([1n], { value: PRICE + 1n, account: customer.account }),
      shop,
      "WrongPayment",
    );
  });

  it("refuses unknown and inactive items", async () => {
    const shop = await deployShop();
    await viem.assertions.revertWithCustomError(shop.write.buy([9n], { value: PRICE }), shop, "ItemUnavailable");
    await shop.write.setItem([1n, PRICE, false]);
    await viem.assertions.revertWithCustomError(shop.write.buy([1n], { value: PRICE }), shop, "ItemUnavailable");
  });

  it("lets only the merchant set items and the vault, and the vault only once", async () => {
    const shop = await deployShop();
    await viem.assertions.revertWithCustomError(
      shop.write.setItem([2n, PRICE, true], { account: other.account }),
      shop,
      "NotMerchant",
    );
    await viem.assertions.revertWithCustomError(
      shop.write.setVault([other.account.address]),
      shop,
      "VaultAlreadySet",
    );
    const fresh = await viem.deployContract("Shop", [merchant.account.address]);
    await viem.assertions.revertWithCustomError(
      fresh.write.setVault([other.account.address], { account: other.account }),
      fresh,
      "NotMerchant",
    );
  });

  it("lets only the vault mark refunds, never beyond what was paid", async () => {
    const shop = await deployShop();
    await shop.write.buy([1n], { value: PRICE, account: customer.account });
    await viem.assertions.revertWithCustomError(
      shop.write.markRefunded([1n, PRICE], { account: merchant.account }),
      shop,
      "NotVault",
    );
    await viem.assertions.revertWithCustomError(
      shop.write.markRefunded([1n, PRICE + 1n], { account: vault.account }),
      shop,
      "OverRefundable",
    );
    await viem.assertions.revertWithCustomError(
      shop.write.markRefunded([2n, 1n], { account: vault.account }),
      shop,
      "UnknownOrder",
    );
    await viem.assertions.emitWithArgs(
      shop.write.markRefunded([1n, PRICE], { account: vault.account }),
      shop,
      "RefundRecorded",
      [1n, PRICE, PRICE],
    );
    assert.equal(await shop.read.refundable([1n]), 0n);
    await viem.assertions.revertWithCustomError(
      shop.write.markRefunded([1n, 1n], { account: vault.account }),
      shop,
      "OverRefundable",
    );
  });
});
