import { ConnectButton } from "@rainbow-me/rainbowkit";
import { detectQorex } from "bowline";
import { NavLink, Outlet } from "react-router-dom";
import { useAccount } from "wagmi";

import { EVM_CHAIN_ID, VAULT_ADDRESS } from "../chain/generated/contracts.js";
import { Notice } from "../ui/Notice.js";

const LINKS = [
  ["/", "Shop"],
  ["/chat", "Refund chat"],
  ["/merchant", "Merchant"],
  ["/dashboard", "Dashboard"],
] as const;

export function Layout() {
  const { isConnected, chainId } = useAccount();
  const qorex = detectQorex();
  return (
    <div className="page">
      <header className="header">
        <strong className="brand">RefundGuard</strong>
        <nav>
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {label}
            </NavLink>
          ))}
        </nav>
        <ConnectButton showBalance={false} />
      </header>
      <Notice kind="warn">Demo shop on QoreChain testnet: testnet QOR only, no real goods or money.</Notice>
      {!qorex.present && <Notice kind="warn">QoreX was not found. Install QoreX to sign sessions and approvals.</Notice>}
      {isConnected && chainId !== EVM_CHAIN_ID && <Notice kind="warn">Switch QoreX to QoreChain testnet (chain {EVM_CHAIN_ID}).</Notice>}
      {/^0x0{40}$/.test(VAULT_ADDRESS) && <Notice kind="warn">The contracts are not deployed yet.</Notice>}
      <main>
        <Outlet />
      </main>
    </div>
  );
}
