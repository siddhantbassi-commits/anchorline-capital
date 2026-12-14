import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { getReadyDb } from "@/lib/runtime";
import { getHealth } from "@/lib/views";

export const dynamic = "force-dynamic";

/** Health for humans and monitors. Reports which parts are configured, never any secret. */
export async function GET(): Promise<NextResponse> {
  const env = getEnv();
  let db = false;
  let health = null;
  try {
    const d = await getReadyDb();
    db = true;
    health = await getHealth(d);
  } catch {
    db = false;
  }
  return NextResponse.json({
    ok: db,
    db,
    commit: env.commit ? env.commit.slice(0, 7) : null,
    paperOnly: true,
    tradingMode: env.tradingMode,
    configured: { alpaca: Boolean(env.alpacaKeyId && env.alpacaSecret), model: Boolean(env.geminiKey), mail: Boolean(env.smtpUser && env.smtpPass), cronSecret: Boolean(env.cronSecret), appUrl: Boolean(env.appUrl) },
    pilot: { start: env.pilotStart, end: env.pilotEnd },
    health,
  }, { status: db ? 200 : 503, headers: { "cache-control": "no-store" } });
}
