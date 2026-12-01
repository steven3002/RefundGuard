/**
 * The page frame shows one notice at a time, the most important first, and only where it blocks
 * something: being offline blocks everything; a wrong network blocks every write; contracts that are
 * not deployed leave nothing to read; a missing QoreX matters only on pages that ask for a signature.
 */
export type ShellNoticeId = "offline" | "wrong-network" | "not-deployed" | "no-qorex";

export interface ShellFacts {
  online: boolean;
  connected: boolean;
  chainId: number | undefined;
  expectedChainId: number;
  deployed: boolean;
  qorexPresent: boolean;
  /** The page's main action needs a QoreX signature. */
  pageSigns: boolean;
}

export function pickShellNotice(f: ShellFacts): ShellNoticeId | null {
  if (!f.online) return "offline";
  if (f.connected && f.chainId !== f.expectedChainId) return "wrong-network";
  if (!f.deployed) return "not-deployed";
  if (!f.qorexPresent && f.pageSigns) return "no-qorex";
  return null;
}

export function shellNoticeText(id: ShellNoticeId, expectedChainId: number): string {
  switch (id) {
    case "offline":
      return "You're offline. Nothing on this page can be read or sent until the connection is back.";
    case "wrong-network":
      return `Switch QoreX to QoreChain testnet (chain ${expectedChainId}).`;
    case "not-deployed":
      return "The shop's contracts aren't deployed yet. Live numbers will appear here after the deploy.";
    case "no-qorex":
      return "QoreX was not found. Install QoreX to sign sessions and approvals.";
  }
}

/** Routes whose main action needs a QoreX signature. */
export function pageSigns(pathname: string): boolean {
  return /^\/(chat|merchant|owner(\/approvals)?)\/?$/.test(pathname);
}

export const isZeroAddress = (a: string) => /^0x0{40}$/i.test(a);
