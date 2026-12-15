import { NextResponse } from "next/server";
import { getCompliance } from "@/lib/compliance";
import { getReadyDb } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json({ ok: true, view: await getCompliance(await getReadyDb()) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
