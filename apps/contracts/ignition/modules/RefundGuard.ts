import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { parseEther } from "viem";

/**
 * Deploys Shop and RefundVault from the merchant's account (account 0), links them, lists the two
 * items and deposits the approval reserve. The refund float account and the agent account come from
 * the setup tool's `init` (REFUNDGUARD_REFUNDER_ACCOUNT and REFUNDGUARD_AGENT_ACCOUNT in .env).
 * Deploy before opening any scoped window: a window with allowed targets refuses contract creation.
 */
export default buildModule("RefundGuardModule", (m) => {
  const merchant = m.getAccount(0);
  const refunder = m.getParameter<string>("refunder", process.env.REFUNDGUARD_REFUNDER_ACCOUNT);
  const agentAccount = m.getParameter<string>("agentAccount", process.env.REFUNDGUARD_AGENT_ACCOUNT);
  const cosmosChainId = m.getParameter("cosmosChainId", "qorechain-diana");
  const smallPrice = m.getParameter("smallPrice", parseEther(process.env.REFUNDGUARD_SMALL_PRICE_QOR ?? "2"));
  const largePrice = m.getParameter("largePrice", parseEther(process.env.REFUNDGUARD_LARGE_PRICE_QOR ?? "8"));
  const reserve = m.getParameter("reserve", parseEther(process.env.REFUNDGUARD_RESERVE_QOR ?? "10"));

  const shop = m.contract("Shop", [merchant]);
  const vault = m.contract("RefundVault", [merchant, refunder, agentAccount, shop, cosmosChainId]);
  m.call(shop, "setVault", [vault]);
  m.call(shop, "setItem", [1n, smallPrice, true], { id: "listSmallItem" });
  m.call(shop, "setItem", [2n, largePrice, true], { id: "listLargeItem" });
  m.call(vault, "deposit", [], { value: reserve });

  return { shop, vault };
});
