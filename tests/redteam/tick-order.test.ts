import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A model call that never returns (provider hang) when `state.hang` is true. Everything else is real.
const state = vi.hoisted(() => ({ hang: true }));
vi.mock("@/lib/ai/events", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/events")>();
  return { ...real, readPendingNews: () => (state.hang ? new Promise(() => undefined) : Promise.resolve({ read: 0, events: 0, tradable: 0 })) };
});

import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed } from "@/lib/store";
import { runTick } from "@/lib/jobs/tick";
import { tradesByStatus } from "@/lib/exec/trading";
import { FakeBroker } from "../helpers/fake-broker";

delete process.env.SMTP_USER;
process.env.MAIL_MODE = "sandbox";
let db: Db;
beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<rss><channel></channel></rss>", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

async function seedStalePosition(broker: FakeBroker): Promise<void> {
  broker.setPrice("ACME", 50, 49.8);
  await db.query("insert into anchor.trades (ticker, status, qty, entry_at, entry_price, exit_by, reason) values ('ACME','open',80,'2026-12-15T15:00:00Z',50,'2026-12-17','test')");
  broker.pos.ACME = { qty: 80, avg: 50 };
  broker.cash -= 4000;
}

describe("RT-TICK-1 [FINDING] a hung model call must not stop the forced exit on the last allowed day", () => {
  it("control: with a healthy reader the stale position is sold on the tick", async () => {
    state.hang = false;
    const broker = new FakeBroker();
    await seedStalePosition(broker);
    await runTick(db, broker, new Date("2026-12-18T15:00:00Z"));
    expect(broker.pos.ACME).toBeUndefined();
  });
  it("an open position past its last day is still sold when the news reader hangs", async () => {
    state.hang = true;
    const broker = new FakeBroker();
    await seedStalePosition(broker);
    const tick = runTick(db, broker, new Date("2026-12-18T15:00:00Z")); // Friday 10:00 NY
    await Promise.race([tick, new Promise((r) => setTimeout(r, 3000))]);
    expect((await tradesByStatus(db, ["closed", "closing"])).length).toBe(1);
    expect(broker.pos.ACME).toBeUndefined();
  });
});
