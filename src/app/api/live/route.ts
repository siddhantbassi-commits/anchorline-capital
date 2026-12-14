import { NextResponse } from "next/server";
import { getReadyDb } from "@/lib/runtime";
import { getLive } from "@/lib/views";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Live portfolio state for the dashboards (polled every few seconds). Public, read-only, no personal data. */
export async function GET(): Promise<NextResponse> {
  try {
    const db = await getReadyDb();
    return NextResponse.json({ ok: true, live: await getLive(db) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "unavailable" }, { status: 503 });
  }
}
