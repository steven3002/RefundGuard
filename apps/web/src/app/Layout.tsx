import { detectQorex } from "bowline";
import { MessageSquare, ReceiptText, Store, UserRound, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAccount, useSwitchChain } from "wagmi";

import { EVM_CHAIN_ID, VAULT_ADDRESS } from "../chain/generated/contracts.js";
import { Notice } from "../ui/Notice.js";
import { ErrorBoundary } from "./ErrorPages.js";
import { isZeroAddress, pageSigns, pickShellNotice, shellNoticeText } from "../ui/pageNotice.js";
import { WalletButton } from "../ui/WalletButton.js";

/** Where to get QoreX: the official install table (qorechain-docs 52b93f9, docs/qorex/overview.md, lines 62-66). */
export const QOREX_URL = "https://docs.qorechain.io/qorex/overview";
export const SOURCE_URL = "https://github.com/steven3002/RefundGuard";
export const DEMO_SENTENCE = "Demo shop on QoreChain testnet: testnet QOR only, no real goods or money.";

type NavItem = { to: string; label: string; short: string; icon: LucideIcon; end?: boolean };
const CUSTOMER: NavItem[] = [
  { to: "/shop", label: "Shop", short: "Shop", icon: Store },
  { to: "/chat", label: "Refund chat", short: "Chat", icon: MessageSquare },
];
const OWNER: NavItem[] = [
  { to: "/owner", label: "Overview", short: "Owner", icon: UserRound, end: true },
  { to: "/owner/approvals", label: "Approvals", short: "Approvals", icon: UserRound },
  { to: "/owner/activity", label: "Record", short: "Record", icon: ReceiptText },
];
const MOBILE: NavItem[] = [CUSTOMER[0], CUSTOMER[1], OWNER[0], OWNER[2]];

/** The brand mark: a circle crossed by a line, a load line painted on a hull, the limit you can't go past. */
export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M2 16h28" stroke="currentColor" strokeWidth="3.5" />
    </svg>
  );
}

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-11 items-center rounded-pill px-3 text-sm font-semibold transition-colors ${isActive ? "bg-ink text-white" : "text-ink hover:bg-panel"}`;

function NavGroup({ title, items }: { title: string; items: NavItem[] }) {
  return (
    <div className="flex items-center gap-1">
      <span className="label mr-1 text-muted">{title}</span>
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end} className={navClass}>
          {i.label}
        </NavLink>
      ))}
    </div>
  );
}

export function TestnetTag() {
  return (
    <span className="pill whitespace-nowrap bg-yellow font-bold text-ink" title={DEMO_SENTENCE}>
      Testnet<span className="hidden sm:inline">&nbsp;demo</span>
    </span>
  );
}

function ShellNotice() {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const { pathname } = useLocation();
  const online = useOnline();
  const id = pickShellNotice({
    online,
    connected: isConnected,
    chainId,
    expectedChainId: EVM_CHAIN_ID,
    deployed: !isZeroAddress(VAULT_ADDRESS),
    qorexPresent: detectQorex().present,
    pageSigns: pageSigns(pathname),
  });
  if (!id) return null;
  return (
    <div className="mx-auto max-w-page px-4 sm:px-8">
      <Notice
        kind={id === "not-deployed" ? "info" : "warn"}
        action={
          id === "wrong-network" ? (
            <button type="button" className="btn-secondary" disabled={isPending} onClick={() => switchChain({ chainId: EVM_CHAIN_ID })}>
              {isPending ? "Switch in QoreX…" : "Switch network"}
            </button>
          ) : id === "no-qorex" ? (
            <a className="btn-secondary" href={QOREX_URL} target="_blank" rel="noreferrer">
              Get QoreX
            </a>
          ) : undefined
        }
      >
        {shellNoticeText(id, EVM_CHAIN_ID)}
      </Notice>
    </div>
  );
}

/** A crash on one page shows the crash page inside the frame; moving to another page starts fresh. */
function PageBoundary() {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary key={pathname}>
      <Outlet />
    </ErrorBoundary>
  );
}

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col pb-20 md:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-pill focus:bg-ink focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-page items-center gap-3 px-4 sm:px-8">
          <Link to="/" className="flex min-h-11 items-center gap-2 no-underline" aria-label="RefundGuard, home">
            <BrandMark className="h-6 w-6 text-ink" />
            <span className="display text-xl tracking-[0.02em] sm:text-2xl">RefundGuard</span>
          </Link>
          <TestnetTag />
          <nav aria-label="Main" className="ml-auto hidden items-center gap-5 lg:flex">
            <NavGroup title="Customer" items={CUSTOMER} />
            <NavGroup title="Shop owner" items={OWNER} />
          </nav>
          <div className="ml-auto lg:ml-2">
            <span className="hidden sm:inline">
              <WalletButton />
            </span>
            <span className="sm:hidden">
              <WalletButton compact />
            </span>
          </div>
        </div>
        <nav aria-label="Main" className="mx-auto hidden max-w-page items-center gap-5 overflow-x-auto px-4 pb-2 sm:px-8 md:flex lg:hidden">
          <NavGroup title="Customer" items={CUSTOMER} />
          <NavGroup title="Shop owner" items={OWNER} />
        </nav>
      </header>
      <ShellNotice />
      <main id="main" className="flex-1">
        <PageBoundary />
      </main>
      <Footer />
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-paper md:hidden">
        {MOBILE.map((i) => (
          <NavLink
            key={i.to}
            to={i.to}
            end={i.end}
            className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${isActive ? "text-ink" : "text-muted"}`}
          >
            {({ isActive }) => (
              <>
                <i.icon aria-hidden="true" className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
                <span className={isActive ? "underline decoration-2 underline-offset-4" : ""}>{i.short}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Footer() {
  return (
    <footer className="on-dark mx-2 mb-2 mt-16 rounded-[32px] bg-ink px-6 py-10 text-white sm:mx-4 sm:mb-4 sm:px-12">
      <div className="mx-auto grid max-w-page gap-8 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2">
            <BrandMark className="h-6 w-6 text-white" />
            <span className="display text-2xl">RefundGuard</span>
          </div>
          <p className="mt-4 max-w-prose text-sm text-white">{DEMO_SENTENCE}</p>
          <p className="mt-2 max-w-prose text-sm text-muted-dark">
            Anything labelled "Demo" is part of the demo shop. Every live number is read from QoreChain testnet (chain {EVM_CHAIN_ID}).
          </p>
        </div>
        <div>
          <p className="label text-muted-dark">Check it yourself</p>
          <ul className="mt-3 space-y-1 text-sm">
            <li>
              <a className="inline-flex min-h-11 items-center underline hover:text-yellow" href={`${SOURCE_URL}#readme`} target="_blank" rel="noreferrer">
                README: run it yourself
              </a>
            </li>
            <li>
              <a className="inline-flex min-h-11 items-center underline hover:text-yellow" href={SOURCE_URL} target="_blank" rel="noreferrer">
                Source code (MIT)
              </a>
            </li>
          </ul>
        </div>
        <div>
          <p className="label text-muted-dark">Credits</p>
          <p className="mt-3 text-sm text-muted-dark">
            Built with create-qorechain-dapp, Bowline, RainbowKit and QoreX.{" "}
            <a className="underline text-white hover:text-yellow" href={`${SOURCE_URL}#design-and-credits`} target="_blank" rel="noreferrer">
              Design and credits
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
