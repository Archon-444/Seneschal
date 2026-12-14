import { beforeEach, describe, expect, it } from "vitest";
import { makeWorkspace, resetDb, type TestActor } from "../helpers";
import { createManualDeadline, deadlineLabel, listDeadlines } from "@/server/services/deadlines";
import { dashboardKpis, upcomingWindow } from "@/server/services/dashboard";
import { todayInDubai } from "@/server/calculators/dates";

// The dashboard's Upcoming panel is labelled "next 30 days" next to the
// "Deadlines · next 30 days" stat. Both read upcomingWindow(), so the panel
// never lists a deadline the label (or the count) leaves out.

const DAY = 86_400_000;
const offset = (base: Date, days: number) => new Date(base.getTime() + days * DAY);

let W: TestActor;

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Dashboard WS");
});

describe("dashboard upcoming window", () => {
  it("runs from today through today + 30, both ends inclusive", () => {
    const window = upcomingWindow(new Date("2026-12-14T00:00:00.000Z"));
    expect(window.from.toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(window.to.toISOString()).toBe("2027-01-13T00:00:00.000Z");
  });

  it("the Upcoming panel lists only what the next-30-days count counts", async () => {
    const today = todayInDubai();
    for (const [title, days] of [
      ["yesterday", -1],
      ["today", 0],
      ["day 30", 30],
      ["day 31", 31],
      ["day 90", 90],
    ] as const) {
      await createManualDeadline(W.ctx, { title, dueAt: offset(today, days) });
    }

    const upcoming = await listDeadlines(W.ctx, upcomingWindow(today));
    expect(upcoming.map(deadlineLabel)).toEqual(["today", "day 30"]);

    const kpis = await dashboardKpis(W.ctx);
    expect(kpis.upcomingDeadlines).toBe(upcoming.length);
  });
});
