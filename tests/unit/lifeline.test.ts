import { describe, expect, it } from "vitest";
import { buildLifeline, gateState, type LifelineInput } from "@/server/services/lifeline";
import { buildExhibitBundle, type ExhibitInput } from "@/server/services/exhibits";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

// The canvas example: Marina Heights Tower 1204, term 16 Jan 2026 – 15 Jan 2027,
// a 90-day notice gate on 17 Oct 2026, notice served 10 Sep, today 24 Sep.
function marina(overrides: Partial<LifelineInput> = {}): LifelineInput {
  return {
    today: d("2026-09-24"),
    term: { start: d("2026-01-16"), end: d("2027-01-15") },
    payments: [
      { seq: 1, dueDate: d("2026-01-16"), amount: 18_000, status: "CLEARED" },
      { seq: 2, dueDate: d("2026-04-16"), amount: 18_000, status: "CLEARED" },
      { seq: 3, dueDate: d("2026-07-16"), amount: 18_000, status: "DEPOSITED" },
      { seq: 4, dueDate: d("2026-10-16"), amount: 18_000, status: "SCHEDULED" },
    ],
    gateAt: d("2026-10-17"),
    noticeServedAt: new Date("2026-09-10T10:30:00Z"),
    steps: [
      { key: "index", label: "Index captured", at: d("2026-08-28"), amount: 96_000, done: true },
      { key: "approval", label: "Owner approved", at: new Date("2026-09-04T14:47:00Z"), done: true },
      { key: "notice", label: "Notice served", at: new Date("2026-09-10T10:30:00Z"), detail: "Courier, proof on file", done: true },
      { key: "offer", label: "Offer v1 sent", at: new Date("2026-09-18T06:05:00Z"), done: true },
    ],
    next: { start: d("2027-01-16"), end: d("2028-01-15"), annualRent: 78_000, agreed: false },
    ...overrides,
  };
}

describe("gateState", () => {
  it("is met when the notice was served on or before the gate, in Dubai days", () => {
    expect(gateState({ today: d("2026-11-01"), gateAt: d("2026-10-17"), noticeServedAt: new Date("2026-10-16T21:00:00Z") })).toBe("MET");
    // 20:30 UTC on the 17th is already 18 Oct in Dubai: one day late.
    expect(gateState({ today: d("2026-11-01"), gateAt: d("2026-10-17"), noticeServedAt: new Date("2026-10-17T20:30:00Z") })).toBe("MISSED");
  });

  it("is open until the gate passes without a served notice, then missed", () => {
    expect(gateState({ today: d("2026-10-17"), gateAt: d("2026-10-17"), noticeServedAt: null })).toBe("OPEN");
    expect(gateState({ today: d("2026-10-18"), gateAt: d("2026-10-17"), noticeServedAt: null })).toBe("MISSED");
  });
});

describe("buildLifeline", () => {
  it("closes a superseded gate without inventing proof or erasing an earlier miss", () => {
    const settled = { noticeServedAt: null, today: d("2026-11-01") };
    const line = buildLifeline(marina({ ...settled, renewedAt: d("2026-10-16") }));
    expect(line.gate.state).toBe("CLOSED");
    expect(line.window.steps.find((step) => step.key === "gate")?.detail).toBe("renewed without recorded service");
    expect(buildLifeline(marina({ ...settled, renewedAt: d("2026-10-18") })).gate.state).toBe("MISSED");
  });

  it("reports the gate as met and how early the notice was served", () => {
    const line = buildLifeline(marina());
    expect(line.gate).toEqual({ at: d("2026-10-17"), state: "MET", days: 37 });
    const gate = line.window.steps.find((step) => step.key === "gate");
    expect(gate).toMatchObject({ label: "Gate · met", detail: "notice served 37 days early", done: true });
  });

  it("counts the days left while the gate is open, and the days past once missed", () => {
    const open = buildLifeline(marina({ noticeServedAt: null }));
    expect(open.gate).toMatchObject({ state: "OPEN", days: 23 });
    expect(open.window.steps.find((step) => step.key === "gate")?.detail).toBe("23 days left to serve notice");
    const missed = buildLifeline(marina({ noticeServedAt: null, today: d("2026-10-20") }));
    expect(missed.gate).toMatchObject({ state: "MISSED", days: 3 });
    expect(missed.window.steps.find((step) => step.key === "gate")?.detail).toBe("passed 3 days ago without notice");
  });

  it("spans the term lane from the month the term starts to the end of the second month after it", () => {
    const line = buildLifeline(marina());
    expect(line.term.from).toEqual(d("2026-01-01"));
    expect(line.term.to).toEqual(d("2027-04-01"));
    expect(line.term.ticks.at(-1)?.label).toBe("Mar");
    expect(line.term.ticks[0]).toEqual({ at: 0, label: "Jan 26" });
    expect(line.term.ticks.map((tick) => tick.label)).toContain("Jan 27");
    expect(line.term.ticks.map((tick) => tick.label)).toContain("Sept");
    for (const tick of line.term.ticks) expect(tick.at).toBeGreaterThanOrEqual(0);
    expect(line.term.bar.left).toBeGreaterThan(0);
    expect(line.term.bar.right).toBeLessThan(1);
    expect(line.term.today).not.toBeNull();
    expect(line.term.gate).toBeGreaterThan(line.term.today!);
  });

  it("marks cheques cleared, due or overdue against today", () => {
    const line = buildLifeline(
      marina({
        payments: [
          { seq: 1, dueDate: d("2026-01-16"), amount: 18_000, status: "CLEARED" },
          { seq: 2, dueDate: d("2026-04-16"), amount: 18_000, status: "SCHEDULED" },
          { seq: 3, dueDate: d("2026-07-16"), amount: 18_000, status: "CANCELLED" },
          { seq: 4, dueDate: d("2026-10-16"), amount: 18_000, status: "SCHEDULED" },
        ],
      }),
    );
    expect(line.term.cheques.map((cheque) => [cheque.seq, cheque.state])).toEqual([
      [1, "CLEARED"],
      [2, "LATE"],
      [4, "DUE"],
    ]);
    expect(line.term.cheques[1].label).toBe("Cheque 2 overdue");
  });

  it("zooms the window onto the renewal stretch, with today and the gate inside", () => {
    const line = buildLifeline(marina());
    expect(line.window.from).toEqual(d("2026-08-18"));
    expect(line.window.to).toEqual(d("2026-10-31"));
    expect(line.window.today).not.toBeNull();
    expect(line.window.gate).toBeGreaterThan(line.window.today!);
    expect(line.window.ticks.map((tick) => tick.label)).toEqual(["1 Sept", "1 Oct"]);
    // A cheque due inside the window shows there as an awaited step.
    expect(line.window.steps.find((step) => step.key === "cheque-4")).toMatchObject({ done: false, amount: 18_000 });
  });

  it("orders steps by date and keeps overlapping labels on different rows", () => {
    const line = buildLifeline(
      marina({
        steps: [
          { key: "a", label: "Index captured", at: d("2026-09-01"), done: true },
          { key: "b", label: "Owner approved", at: d("2026-09-02"), done: true },
          { key: "c", label: "Notice served", at: d("2026-09-03"), done: true },
        ],
      }),
    );
    const [a, b, c] = line.window.steps.filter((step) => ["a", "b", "c"].includes(step.key));
    expect([a.key, b.key, c.key]).toEqual(["a", "b", "c"]);
    expect(new Set([a.row, b.row, c.row]).size).toBe(3);
    for (const step of line.window.steps) {
      expect(step.at).toBeGreaterThanOrEqual(0);
      expect(step.at).toBeLessThanOrEqual(1);
    }
  });

  it("right-aligns labels that would run past the right edge", () => {
    const line = buildLifeline(marina());
    const gate = line.window.steps.find((step) => step.key === "gate")!;
    expect(gate.at).toBeGreaterThan(0.7);
    expect(gate.alignEnd).toBe(true);
  });

  it("has no today marker once today is past the lanes", () => {
    const line = buildLifeline(marina({ today: d("2027-06-01") }));
    expect(line.term.today).toBeNull();
    expect(line.window.today).toBeNull();
    expect(line.window.progress).toBe(1);
    expect(line.term.elapsed).toBe(line.term.bar.right);
  });

  it("draws the next term from the day after expiry", () => {
    const line = buildLifeline(marina());
    expect(line.term.next).toMatchObject({ annualRent: 78_000, agreed: false });
    expect(line.term.next!.left).toBeCloseTo(line.term.bar.right, 5);
    expect(line.term.next!.right).toBe(1);
  });
});

describe("buildExhibitBundle", () => {
  function bundle(overrides: Partial<ExhibitInput> = {}) {
    return buildExhibitBundle({
      contractOnFile: true,
      ejariNo: "2026/118402",
      payments: [{ status: "CLEARED" }, { status: "CLEARED" }, { status: "CLEARED" }, { status: "SCHEDULED" }],
      index: { capturedAt: d("2026-08-28"), marketRentAvg: 96_000, provisional: false },
      notice: { status: "SERVED", servedAt: d("2026-09-10") },
      gate: "MET",
      offers: [{ party: "LANDLORD", status: "SENT", sentToTenantAt: d("2026-09-18"), createdAt: d("2026-09-17"), annualRent: 78_000 }],
      successor: null,
      ...overrides,
    });
  }

  it("keeps receipt, deposit and clearance distinct on the timeline and exhibit", () => {
    const payments = (["RECEIVED", "DEPOSITED", "SCHEDULED", "CANCELLED"] as const).map((status, i) => ({
      seq: i + 1, status, dueDate: d("2026-09-03"), amount: 18000,
    }));
    const line = buildLifeline(marina({ payments }));
    expect(line.term.cheques.map((item) => item.label)).toEqual([
      "Cheque 1 received", "Cheque 2 deposited", "Cheque 3 overdue",
    ]);
    expect(bundle({ payments })[2]).toMatchObject({ state: "IN_PROGRESS", note: "0 of 3 cleared" });
    const bounced = [{ ...payments[1], status: "BOUNCED" as const }];
    expect(buildLifeline(marina({ payments: bounced })).term.cheques[0].label).toBe("Cheque 2 bounced");
    expect(bundle({ payments: bounced })[2]).toMatchObject({ state: "GAP", note: "0 of 1 cleared · one needs attention" });
    expect(bundle({ payments: [{ status: "DEPOSITED" }] })[2].state).toBe("IN_PROGRESS");
    expect(bundle({ payments: [{ status: "CLEARED" }] })[2]).toMatchObject({ state: "ON_FILE", note: "1 of 1 cleared" });
  });

  it("files A to G in order, in the canvas example's states", () => {
    const exhibits = bundle();
    expect(exhibits.map((exhibit) => exhibit.letter).join("")).toBe("ABCDEFG");
    expect(exhibits.map((exhibit) => exhibit.state)).toEqual([
      "ON_FILE",
      "ON_FILE",
      "IN_PROGRESS",
      "ON_FILE",
      "ON_FILE",
      "IN_PROGRESS",
      "NOT_YET",
    ]);
    expect(exhibits[2].note).toBe("3 of 4 cleared");
    expect(exhibits[5].note).toBe("answer pending");
    expect(exhibits[6].note).toBe("after agreement");
  });

  it("shows a gap for missing records, not an empty slot", () => {
    const exhibits = bundle({ contractOnFile: false, ejariNo: null, notice: null, gate: "MISSED" });
    expect(exhibits[0]).toMatchObject({ state: "GAP", note: "not uploaded" });
    expect(exhibits[1]).toMatchObject({ state: "GAP", note: "no number recorded" });
    expect(exhibits[4]).toMatchObject({ state: "GAP", note: "not served before the gate" });
  });

  it("keeps a notice awaiting proof in progress, and an unserved notice before the gate as not yet due", () => {
    expect(bundle({ notice: { status: "SERVICE_RECORDED_PENDING_EVIDENCE", servedAt: null }, gate: "OPEN" })[4]).toMatchObject({ state: "IN_PROGRESS" });
    expect(bundle({ notice: null, gate: "OPEN" })[4]).toMatchObject({ state: "NOT_YET", note: "not served yet" });
  });

  it("flags a bounced cheque and a provisional index", () => {
    const exhibits = bundle({
      payments: [{ status: "CLEARED" }, { status: "BOUNCED" }],
      index: { capturedAt: d("2026-08-28"), marketRentAvg: 96_000, provisional: true },
    });
    expect(exhibits[2]).toMatchObject({ state: "GAP", note: "1 of 2 cleared · one needs attention" });
    expect(exhibits[3]).toMatchObject({ state: "IN_PROGRESS", note: "provisional" });
  });

  it("files the agreement and the next tenancy once they exist", () => {
    const exhibits = bundle({
      offers: [{ party: "LANDLORD", status: "ACCEPTED", sentToTenantAt: d("2026-09-18"), createdAt: d("2026-09-17"), annualRent: 78_000 }],
      successor: { startDate: d("2027-01-16"), createdAt: d("2026-10-01") },
    });
    expect(exhibits[5]).toMatchObject({ state: "ON_FILE", note: "agreed", amount: 78_000 });
    expect(exhibits[6]).toMatchObject({ state: "ON_FILE", view: "evidence" });
    expect(exhibits[6].date).toEqual(d("2027-01-16"));
  });

  it("dates a late-evening capture and service by the Dubai day, not the UTC day", () => {
    // 21:30 UTC is 01:30 the next morning in Dubai.
    const exhibits = bundle({
      index: { capturedAt: new Date("2026-08-28T21:30:00Z"), marketRentAvg: 96_000, provisional: false },
      notice: { status: "SERVED", servedAt: new Date("2026-09-10T20:15:00Z") },
    });
    expect(exhibits[3].date).toEqual(d("2026-08-29"));
    expect(exhibits[4].date).toEqual(d("2026-09-11"));
  });
});

describe("buildLifeline: busy days", () => {
  it("shares one marker per day and shortens a long day to its first step and a count", () => {
    const day = new Date("2026-12-14T05:49:00Z");
    const line = buildLifeline({
      today: new Date("2026-12-14T00:00:00Z"),
      term: { start: new Date("2026-04-18T00:00:00Z"), end: new Date("2027-04-18T00:00:00Z") },
      payments: [],
      gateAt: new Date("2027-01-18T00:00:00Z"),
      noticeServedAt: day,
      steps: ["Case opened", "Notice served", "Offer v1 sent", "Terms agreed"].map((label, index) => ({ key: `s${index}`, label, at: day, done: true })),
      next: null,
    });
    const busy = line.window.steps.filter((step) => step.keys.includes("s0"));
    expect(busy).toHaveLength(1);
    expect(busy[0]).toMatchObject({ label: "Case opened · 3 more", labels: ["Case opened", "Notice served", "Offer v1 sent", "Terms agreed"] });
    expect(line.window.rows).toBeGreaterThanOrEqual(1);
  });
});
