import { NextResponse } from "next/server";
import { getReadyDb } from "@/lib/runtime";
import { getFamilyView } from "@/lib/views";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  try {
    const { token } = await ctx.params;
    const view = await getFamilyView(await getReadyDb(), token);
    if (!view) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    return NextResponse.json({ ok: true, view }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "unavailable" }, { status: 503 });
  }
}
