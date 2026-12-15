"use client";

import { useEffect, useRef, useState } from "react";
import type { TapeItem } from "@/lib/views";
import { fmtSignedPct, fmtUsd, tone } from "./format";
import { useLive } from "./providers";

function Chip({ item, hidden }: { item: TapeItem; hidden?: boolean }) {
  const prev = useRef(item.price);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (item.price === prev.current) return;
    setFlash(item.price > prev.current ? "up" : "down");
    prev.current = item.price;
    const t = window.setTimeout(() => setFlash(null), 1200);
    return () => window.clearTimeout(t);
  }, [item.price]);
  const t = tone(item.changePct, 0.005);
  return (
    <li className={`chip ${flash ? `flash-${flash}` : ""}`} aria-hidden={hidden || undefined}>
      <span className="chip__sym">{item.symbol}</span>
      {item.kind === "index" && <span className="chip__tag">INDEX</span>}
      <span className="chip__px">{fmtUsd(item.price)}</span>
      <span className={`chip__chg tone-${t}`}>
        <span aria-hidden="true">{t === "gain" ? "▲" : t === "loss" ? "▼" : "•"}</span> {item.changePct == null ? "n/a" : fmtSignedPct(item.changePct)}
      </span>
    </li>
  );
}

/** Stock-exchange style scrolling tape of held positions and SPY/QQQ. Pauses on hover, static for reduced motion. */
export function TickerTape() {
  const { live, status } = useLive();
  const tape = live?.tape ?? [];
  const hasPositions = tape.some((t) => t.kind === "position");
  const market = live?.market.label ?? "";
  const recorded = live?.source === "recorded";

  let body: React.ReactNode;
  if (!live && status !== "error") {
    body = <p className="tape__msg">Connecting to live prices&hellip;</p>;
  } else if (tape.length === 0) {
    body = (
      <p className="tape__msg">
        <strong>No open positions</strong> <span aria-hidden="true">&middot;</span> {market || "Market status unavailable"} <span aria-hidden="true">&middot;</span> {live ? "Index prices are not available right now." : "Live prices are not reachable at the moment."}
      </p>
    );
  } else {
    const reps = Math.max(1, Math.ceil(14 / (tape.length + (hasPositions ? 0 : 1))));
    const group = (hidden: boolean) =>
      Array.from({ length: reps }).flatMap((_, r) => [
        ...(!hasPositions && r >= 0 ? [<li key={`np-${r}`} className="chip chip--note" aria-hidden={hidden || undefined}>No open positions &middot; {market}</li>] : []),
        ...tape.map((it) => <Chip key={`${r}-${it.symbol}`} item={it} hidden={hidden || r > 0} />),
      ]);
    const dur = Math.max(30, (tape.length + (hasPositions ? 0 : 1)) * reps * 4.2);
    body = (
      <div className="tape__track" style={{ animationDuration: `${dur}s` }}>
        <ul className="tape__group" aria-label="Held positions and market indexes">{group(false)}</ul>
        <ul className="tape__group" aria-hidden="true">{group(true)}</ul>
      </div>
    );
  }

  return (
    <div className="tape" role="region" aria-label="Live ticker tape">
      <div className="tape__label">
        <span className={`dot ${recorded ? "dot--idle" : "dot--live"}`} aria-hidden="true" />
        {recorded ? "LAST RECORDED" : "LIVE"}
      </div>
      <div className="tape__viewport" tabIndex={0} aria-label="Scrolling prices. Hover or focus to pause.">{body}</div>
      {market && <div className="tape__session"><span className={`dot ${live?.market.session === "open" ? "dot--live" : "dot--idle"}`} aria-hidden="true" />{market}</div>}
    </div>
  );
}
