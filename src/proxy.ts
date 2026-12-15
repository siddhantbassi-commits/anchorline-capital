import { NextResponse, type NextRequest } from "next/server";
import { getData } from "@/app/_lib/data";

/**
 * A family link or an evidence link that belongs to nothing must answer HTTP 404. Pages stream, so by the time a page itself finds
 * nothing the status line is already sent as 200; checking here, before rendering starts, gives a real 404 (with the site's own
 * "not found" page). Known tokens and ids are kept for a short while so this adds almost no time. If anything goes wrong here the
 * request simply carries on to the page, which still shows its friendly message.
 */
export const config = { matcher: ["/family/:token", "/evidence/:id"] };

interface Known { at: number; families: Set<string>; trades: Set<string> }
let known: Known | null = null;

async function load(): Promise<Known> {
  const db = await getData();
  const [f, t] = await Promise.all([db.query("select token from anchor.families"), db.query("select id from anchor.trades")]);
  known = { at: Date.now(), families: new Set(f.map((r) => String((r as { token: unknown }).token))), trades: new Set(t.map((r) => String((r as { id: unknown }).id))) };
  return known;
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  const m = /^\/(family|evidence)\/([^/]+)\/?$/.exec(req.nextUrl.pathname);
  if (!m) return NextResponse.next();
  const [, kind, id] = m;
  try {
    let k = known && Date.now() - known.at < 60_000 ? known : await load();
    let ok = kind === "family" ? k.families.has(id) : k.trades.has(id);
    // A trade made a moment ago may not be in the remembered list yet: look again once before saying no.
    if (!ok && Date.now() - k.at > 3_000) {
      k = await load();
      ok = kind === "family" ? k.families.has(id) : k.trades.has(id);
    }
    if (!ok) return NextResponse.rewrite(new URL("/not-found-404", req.url));
  } catch {
    // fail open
  }
  return NextResponse.next();
}
