/**
 * Development sample mode only (SAMPLE_DATA=1, not production, no DATABASE_URL): load the sample rows once at server start,
 * so /api/live, /api/health and every page see the same data. In every other case this does nothing at all.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.SAMPLE_DATA !== "1") return;
  const { isSampleMode, ensureSampleSeed } = await import("@/lib/sample/seed");
  if (!isSampleMode()) return;
  const { getReadyDb } = await import("@/lib/runtime");
  await ensureSampleSeed(await getReadyDb());
}
