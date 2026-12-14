import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { getBroker } from "@/lib/exec/broker";
import { runTick } from "@/lib/jobs/tick";
import { getReadyDb } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: Request): boolean {
  const secret = getEnv().cronSecret;
  if (!secret) return false;
  const h = req.headers.get("x-cron-secret") ?? (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (h.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= h.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

/** The scheduler entry point. Without the shared secret it answers 401 to everyone. `?only=plan|report|execute|ingest|mail|read|monitor|reconcile` runs one step. */
export async function POST(req: Request): Promise<NextResponse> {
  if (!authorized(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const only = new URL(req.url).searchParams.get("only") ?? undefined;
  try {
    const db = await getReadyDb();
    let broker = null;
    try {
      broker = getBroker();
    } catch {
      broker = null;
    }
    const r = await runTick(db, broker, new Date(), only);
    return NextResponse.json({ ok: r.errors.length === 0, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: false, error: "POST only" }, { status: 405 });
}
