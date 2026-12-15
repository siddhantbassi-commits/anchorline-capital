import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed } from "@/lib/store";
import { buildPlan } from "@/lib/strategy/plan";
import { executePlan, tradesByStatus } from "@/lib/exec/trading";
import { addNews, stubOpenLinks } from "./_fixtures";
import { FakeBroker } from "../helpers/fake-broker";

delete process.env.SMTP_USER;
process.env.MAIL_MODE = "sandbox";
let db: Db;
beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  stubOpenLinks();
});
afterEach(() => vi.unstubAllGlobals());
const at = (iso: string) => new Date(iso);

describe("a data hiccup at the open must not cancel a good trade for the day", () => {
  async function planned(broker: FakeBroker): Promise<void> {
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
  }
  it("volume data failing at 09:36 leaves the trade planned, and it is bought on the next pass", async () => {
    const broker = new FakeBroker();
    await planned(broker);
    const good = broker.avgDollarVolume.bind(broker);
    broker.avgDollarVolume = async () => { throw new Error("bars API 503"); };
    await executePlan(db, broker, at("2026-12-15T14:36:00Z"));
    expect((await tradesByStatus(db, ["planned"])).length).toBe(1);
    expect(broker.orders.length).toBe(0);
    broker.avgDollarVolume = good;
    await executePlan(db, broker, at("2026-12-15T14:37:00Z"));
    expect((await tradesByStatus(db, ["submitted", "open"])).length).toBe(1);
  });
  it("a missing price at 09:36 is retried; after 09:55 it is finally cancelled", async () => {
    const broker = new FakeBroker();
    await planned(broker);
    const snaps = broker.snapshots.bind(broker);
    broker.snapshots = async (s: string[]) => ({ ...(await snaps(s)), ACME: { price: null } as never });
    await executePlan(db, broker, at("2026-12-15T14:40:00Z"));
    expect((await tradesByStatus(db, ["planned"])).length).toBe(1);
    await executePlan(db, broker, at("2026-12-15T15:00:00Z"));
    expect((await tradesByStatus(db, ["cancelled"])).length).toBe(1);
  });
});
