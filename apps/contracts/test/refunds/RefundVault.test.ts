import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createPreVerifiedSigner, createTestPqKey, installPqcMocks, signAndRegisterApproval } from "bowline/testing";
import { artifacts, network } from "hardhat";
import { keccak256, parseEther, stringToHex, type Address } from "viem";

const CHAIN = "qorechain-diana";
const SMALL = parseEther("2");
const LARGE = parseEther("8");
const vectors = JSON.parse(readFileSync(new URL("../vectors/texts.json", import.meta.url), "utf8"));

describe("RefundVault", async () => {
  const { viem, provider } = await network.create();
  await installPqcMocks({ provider, artifacts });
  const [merchant, agent, customer, other, refunder] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const merchantKey = await createPreVerifiedSigner({ walletClient: merchant, signer: merchant.account.address });

  async function deploy() {
    const shop = await viem.deployContract("Shop", [merchant.account.address]);
    const vault = await viem.deployContract("RefundVault", [merchant.account.address, refunder.account.address, agent.account.address, shop.address, CHAIN]);
    await shop.write.setVault([vault.address]);
    await shop.write.setItem([1n, SMALL, true]);
    await shop.write.setItem([2n, LARGE, true]);
    await shop.write.buy([1n], { value: SMALL, account: customer.account });
    await shop.write.buy([2n], { value: LARGE, account: customer.account });
    await vault.write.deposit({ value: parseEther("10") });
    return { shop, vault };
  }

  async function expiryIn(seconds: number): Promise<bigint> {
    return (await publicClient.getBlock()).timestamp + BigInt(seconds);
  }

  function approvalText(vault: Address, orderId: bigint, amount: bigint, nonce: bigint, expiry: bigint) {
    return ["refundguard-v1", "approve", "9800", vault.toLowerCase(), orderId, amount, customer.account.address.toLowerCase(), nonce, expiry].join("|");
  }

  function pauseText(vault: Address, paused: boolean, nonce: bigint, expiry: bigint) {
    return ["refundguard-v1", "pause", "9800", vault.toLowerCase(), paused ? "1" : "0", nonce, expiry].join("|");
  }

  describe("instant refunds", () => {
    it("pays the original payer exactly the value sent from the refund float account", async () => {
      const { shop, vault } = await deploy();
      const tx = vault.write.refund([1n], { value: SMALL, account: refunder.account });
      await viem.assertions.balancesHaveChanged(tx, [
        { address: customer.account.address, amount: SMALL },
        { address: refunder.account.address, amount: -SMALL },
        { address: merchant.account.address, amount: 0n },
        { address: vault.address, amount: 0n },
      ]);
      assert.equal(await shop.read.refundable([1n]), 0n);
    });

    it("still lets the merchant refund from their own account", async () => {
      const { vault } = await deploy();
      const tx = vault.write.refund([1n], { value: SMALL });
      await viem.assertions.balancesHaveChanged(tx, [
        { address: customer.account.address, amount: SMALL },
        { address: merchant.account.address, amount: -SMALL },
      ]);
    });

    it("emits Refunded as an instant refund", async () => {
      const { vault } = await deploy();
      await viem.assertions.emitWithArgs(vault.write.refund([1n], { value: SMALL, account: refunder.account }), vault, "Refunded", [
        1n,
        customer.account.address,
        SMALL,
        false,
      ]);
    });

    it("accepts the refund only from the merchant's or the float account", async () => {
      const { vault } = await deploy();
      for (const caller of [agent, customer, other]) {
        await viem.assertions.revertWithCustomError(vault.write.refund([1n], { value: SMALL, account: caller.account }), vault, "NotRefunder");
      }
    });

    it("refuses roles that share an account or are empty", async () => {
      const shop = await viem.deployContract("Shop", [merchant.account.address]);
      const zero = "0x0000000000000000000000000000000000000000";
      const m = merchant.account.address, r = refunder.account.address, a = agent.account.address;
      for (const args of [[m, m, a], [m, a, a], [a, r, a], [m, zero, a], [m, r, zero]] as const) {
        await assert.rejects(viem.deployContract("RefundVault", [args[0], args[1], args[2], shop.address, CHAIN]));
      }
    });

    it("pays the order once whichever path comes first: instant then approved, or approved then instant", async () => {
      const { shop, vault } = await deploy();
      const expiry = await expiryIn(3600);
      await vault.write.refund([2n], { value: LARGE - 1n, account: refunder.account });
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 40n, expiry));
      await viem.assertions.revertWithCustomErrorWithArgs(vault.write.refundApproved([2n, LARGE, 40n, expiry, a.signatureHex], { account: agent.account }), vault, "OverRefundable", [2n, 1n, LARGE]);
      const b = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, 1n, 41n, expiry));
      await vault.write.refundApproved([2n, 1n, 41n, expiry, b.signatureHex], { account: agent.account });
      assert.equal(await shop.read.refundable([2n]), 0n);
      await viem.assertions.revertWithCustomError(vault.write.refund([2n], { value: 1n, account: refunder.account }), vault, "OverRefundable");
      const paid = (await shop.read.order([2n])).refunded;
      assert.equal(paid, LARGE);
    });

    it("never refunds more than was paid, nor the same order twice", async () => {
      const { vault } = await deploy();
      await viem.assertions.revertWithCustomErrorWithArgs(vault.write.refund([1n], { value: SMALL + 1n }), vault, "OverRefundable", [1n, SMALL, SMALL + 1n]);
      await vault.write.refund([1n], { value: SMALL });
      await viem.assertions.revertWithCustomErrorWithArgs(vault.write.refund([1n], { value: SMALL }), vault, "OverRefundable", [1n, 0n, SMALL]);
    });

    it("refuses unknown orders and zero value", async () => {
      const { vault } = await deploy();
      await viem.assertions.revertWithCustomError(vault.write.refund([99n], { value: 1n }), vault, "UnknownOrder");
      await viem.assertions.revertWithCustomError(vault.write.refund([1n]), vault, "ZeroAmount");
    });
  });

  describe("approval requests and decisions", () => {
    it("records a request from the agent account only", async () => {
      const { vault } = await deploy();
      const reason = keccak256(stringToHex("customer asked"));
      await viem.assertions.emitWithArgs(vault.write.requestApproval([2n, LARGE, reason], { account: agent.account }), vault, "ApprovalRequested", [1n, 2n, LARGE, reason]);
      const [orderId, amount, reasonHash] = await vault.read.requests([1n]);
      assert.deepEqual([orderId, amount, reasonHash], [2n, LARGE, reason]);
      await viem.assertions.revertWithCustomError(vault.write.requestApproval([2n, LARGE, reason]), vault, "NotAgent");
      await viem.assertions.revertWithCustomError(vault.write.requestApproval([2n, LARGE + 1n, reason], { account: agent.account }), vault, "OverRefundable");
    });

    it("records decisions from the agent account only", async () => {
      const { vault } = await deploy();
      const h = keccak256(stringToHex("decision"));
      await viem.assertions.emitWithArgs(vault.write.recordDecision([1n, 5, h], { account: agent.account }), vault, "Decision", [1n, 5, h]);
      await viem.assertions.revertWithCustomError(vault.write.recordDecision([1n, 5, h], { account: customer.account }), vault, "NotAgent");
    });
  });

  describe("approved refunds", () => {
    it("pays the payer from the reserve with the merchant's signature", async () => {
      const { shop, vault } = await deploy();
      const expiry = await expiryIn(3600);
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 7n, expiry));
      const tx = vault.write.refundApproved([2n, LARGE, 7n, expiry, a.signatureHex], { account: agent.account });
      await viem.assertions.balancesHaveChanged(tx, [
        { address: customer.account.address, amount: LARGE },
        { address: vault.address, amount: -LARGE },
      ]);
      assert.equal(await shop.read.refundable([2n]), 0n);
      assert.equal(await vault.read.usedNonce([7n]), true);
    });

    it("refuses a replayed approval", async () => {
      const { shop, vault } = await deploy();
      const expiry = await expiryIn(3600);
      const half = LARGE / 2n;
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, half, 8n, expiry));
      await vault.write.refundApproved([2n, half, 8n, expiry, a.signatureHex], { account: agent.account });
      await viem.assertions.revertWithCustomErrorWithArgs(vault.write.refundApproved([2n, half, 8n, expiry, a.signatureHex], { account: agent.account }), vault, "NonceUsed", [8n]);
      assert.equal(await shop.read.refundable([2n]), half);
    });

    it("refuses a forged approval, a changed amount and an expired one", async () => {
      const { vault } = await deploy();
      const expiry = await expiryIn(3600);
      const forger = createTestPqKey(new Uint8Array(32).fill(9));
      const forged = await signAndRegisterApproval({ walletClient: merchant, chainId: CHAIN, text: approvalText(vault.address, 2n, LARGE, 9n, expiry), keyPair: forger });
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 9n, expiry, forged.signatureHex], { account: agent.account }), vault, "BadSignature");

      const signed = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE / 2n, 10n, expiry));
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 10n, expiry, signed.signatureHex], { account: agent.account }), vault, "BadSignature");

      const past = (await expiryIn(0)) - 1n;
      const old = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 11n, past));
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 11n, past, old.signatureHex], { account: agent.account }), vault, "Expired");
    });

    it("refuses a key without proof of possession", async () => {
      const { vault } = await deploy();
      const expiry = await expiryIn(3600);
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 12n, expiry));
      await merchantKey.setStatus({ possessionProven: false });
      try {
        await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 12n, expiry, a.signatureHex], { account: agent.account }), vault, "PossessionNotProven");
      } finally {
        await merchantKey.setStatus({ possessionProven: true });
      }
    });

    it("accepts approved refunds from the agent account only, within the reserve", async () => {
      const { vault } = await deploy();
      const expiry = await expiryIn(3600);
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 13n, expiry));
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 13n, expiry, a.signatureHex]), vault, "NotAgent");
      await vault.write.withdraw([parseEther("10")]);
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 13n, expiry, a.signatureHex], { account: agent.account }), vault, "InsufficientReserve");
    });
  });

  describe("pause", () => {
    it("pauses with the merchant's signed text relayed by the agent, and blocks refunds", async () => {
      const { vault } = await deploy();
      const expiry = await expiryIn(3600);
      const p = await merchantKey.sign(CHAIN, pauseText(vault.address, true, 20n, expiry));
      await viem.assertions.emitWithArgs(vault.write.setPaused([true, 20n, expiry, p.signatureHex], { account: agent.account }), vault, "Paused", [true]);
      await viem.assertions.revertWithCustomError(vault.write.refund([1n], { value: SMALL }), vault, "IsPaused");
      const a = await merchantKey.sign(CHAIN, approvalText(vault.address, 2n, LARGE, 21n, expiry));
      await viem.assertions.revertWithCustomError(vault.write.refundApproved([2n, LARGE, 21n, expiry, a.signatureHex], { account: agent.account }), vault, "IsPaused");
      await viem.assertions.revertWithCustomErrorWithArgs(vault.write.setPaused([true, 20n, expiry, p.signatureHex], { account: agent.account }), vault, "NonceUsed", [20n]);
      const r = await merchantKey.sign(CHAIN, pauseText(vault.address, false, 22n, expiry));
      await vault.write.setPaused([false, 22n, expiry, r.signatureHex], { account: agent.account });
      await vault.write.refund([1n], { value: SMALL });
    });

    it("refuses a forged or mismatched pause, and other callers", async () => {
      const { vault } = await deploy();
      const expiry = await expiryIn(3600);
      const forged = await signAndRegisterApproval({ walletClient: merchant, chainId: CHAIN, text: pauseText(vault.address, true, 30n, expiry), keyPair: createTestPqKey(new Uint8Array(32).fill(7)) });
      await viem.assertions.revertWithCustomError(vault.write.setPaused([true, 30n, expiry, forged.signatureHex], { account: agent.account }), vault, "BadSignature");
      const resume = await merchantKey.sign(CHAIN, pauseText(vault.address, false, 31n, expiry));
      await viem.assertions.revertWithCustomError(vault.write.setPaused([true, 31n, expiry, resume.signatureHex], { account: agent.account }), vault, "BadSignature");
      await viem.assertions.revertWithCustomError(vault.write.setPaused([true, 32n, expiry, resume.signatureHex], { account: customer.account }), vault, "NotAgent");
      assert.equal(await vault.read.paused(), false);
    });

    it("lets the merchant pause and resume directly", async () => {
      const { vault } = await deploy();
      await vault.write.setPaused([true, 0n, 0n, "0x"]);
      assert.equal(await vault.read.paused(), true);
      await vault.write.setPaused([false, 0n, 0n, "0x"]);
      assert.equal(await vault.read.paused(), false);
    });
  });

  describe("reserve", () => {
    it("takes deposits and withdrawals from the merchant only", async () => {
      const { vault } = await deploy();
      await viem.assertions.revertWithCustomError(vault.write.deposit({ value: 1n, account: other.account }), vault, "NotMerchant");
      await viem.assertions.revertWithCustomError(vault.write.withdraw([1n], { account: agent.account }), vault, "NotMerchant");
      await viem.assertions.balancesHaveChanged(vault.write.withdraw([parseEther("4")]), [{ address: merchant.account.address, amount: parseEther("4") }]);
      await viem.assertions.revertWithCustomError(vault.write.withdraw([parseEther("7")]), vault, "InsufficientReserve");
    });
  });

  describe("signed texts", () => {
    it("match the shared vectors byte for byte", async () => {
      const { vault } = await deploy();
      const swap = (t: string) => t.replace(vectors.vault.toLowerCase(), vault.address.toLowerCase());
      for (const v of vectors.approve) {
        const text = await vault.read.approvalText([BigInt(v.orderId), BigInt(v.amount), v.payer, BigInt(v.nonce), BigInt(v.expiry)]);
        assert.equal(text, swap(v.text));
      }
      for (const v of vectors.pause) {
        assert.equal(await vault.read.pauseText([v.paused, BigInt(v.nonce), BigInt(v.expiry)]), swap(v.text));
      }
    });
  });
});
