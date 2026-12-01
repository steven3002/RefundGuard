import { Home, RotateCw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";

function Page({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-page px-4 py-16 sm:px-8 sm:py-24">
      <p className="label text-muted">{eyebrow}</p>
      <h1 className="display mt-4 text-6xl sm:text-8xl">{title}</h1>
      <div className="mt-6 max-w-prose text-lg">{children}</div>
    </div>
  );
}

/** Any route the app doesn't have: a way forward, not a dead end. */
export function NotFound() {
  return (
    <Page eyebrow="Error 404" title="Page not found.">
      <p>This link doesn't match a page in the RefundGuard demo.</p>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Link to="/" className="btn-primary">
          <Home aria-hidden="true" className="h-4 w-4" />
          Go to the start
        </Link>
        <Link to="/shop" className="link">
          Shop
        </Link>
        <Link to="/owner" className="link">
          Owner overview
        </Link>
      </div>
    </Page>
  );
}

/** What a crash shows: plain words and two ways out, never a stack trace. */
export function CrashPage() {
  return (
    <Page eyebrow="Something broke" title="This page stopped working.">
      <p>Something went wrong while showing this page. No money moved because of it: refunds and approvals happen only on chain, and the chain's limits still hold.</p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
          <RotateCw aria-hidden="true" className="h-4 w-4" />
          Reload
        </button>
        <a href="/" className="btn-secondary">
          <Home aria-hidden="true" className="h-4 w-4" />
          Go to the home page
        </a>
      </div>
    </Page>
  );
}

/** Catches a render crash below it and shows {@link CrashPage}; the error goes to the console only. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("RefundGuard page error", error, info.componentStack);
  }

  render() {
    return this.state.failed ? <CrashPage /> : this.props.children;
  }
}
