"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="wrap page narrow">
      <p className="eyebrow">Temporarily unavailable</p>
      <h1>We could not load this page just now</h1>
      <p className="lede">The records could not be read, usually a short-lived connection problem. Nothing has been lost, and no figure is shown rather than a wrong one.</p>
      {error.digest && <p className="muted small">Reference: <code>{error.digest}</code></p>}
      <p className="btnrow"><button type="button" className="btn" onClick={reset}>Try again</button></p>
    </div>
  );
}
