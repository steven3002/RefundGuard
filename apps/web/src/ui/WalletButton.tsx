import { ConnectButton } from "@rainbow-me/rainbowkit";
import { TriangleAlert, Wallet } from "lucide-react";

/**
 * RainbowKit's Connect button drawn through its documented custom renderer, so it matches the pill
 * buttons. The library still owns the connect, account and network dialogs.
 */
export function WalletButton({ compact = false }: { compact?: boolean }) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
        const pill = "btn min-h-11 px-4";
        if (!mounted)
          return (
            <span aria-hidden="true" className={`${pill} invisible`}>
              Connect QoreX
            </span>
          );
        if (!account || !chain)
          return (
            <button type="button" onClick={openConnectModal} className={`${pill} bg-ink text-white hover:bg-[#2b2b2b]`}>
              <Wallet aria-hidden="true" className="h-4 w-4" />
              {compact ? "Connect" : "Connect QoreX"}
            </button>
          );
        if (chain.unsupported)
          return (
            <button type="button" onClick={openChainModal} className={`${pill} bg-attention text-white`}>
              <TriangleAlert aria-hidden="true" className="h-4 w-4" />
              Wrong network
            </button>
          );
        return (
          <button type="button" onClick={openAccountModal} className={`${pill} border border-control bg-paper text-ink hover:border-ink`}>
            <Wallet aria-hidden="true" className="h-4 w-4" />
            <span className="font-mono text-xs">{account.displayName}</span>
            <span className="sr-only">: open your account</span>
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}
