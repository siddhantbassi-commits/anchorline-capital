import { NextResponse } from "next/server";
import { getReadyDb } from "@/lib/runtime";
import { getKarthikView } from "@/lib/views";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json({ ok: true, view: await getKarthikView(await getReadyDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "unavailable" }, { status: 503 });
  }
}
