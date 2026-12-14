import { describe, expect, it } from "vitest";
import { buildDesk, type DeskInput } from "@/server/services/desk";
import type { PipelineRow } from "@/server/services/renewals";
import type { RenewalNextAction } from "@/server/services/renewalNextAction";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const today = d("2026-12-14");

function row(tenancyId: string, action: Partial<RenewalNextAction>, gate = "2027-01-10", passed = false): PipelineRow {
  return {
    tenancyId,
    unit: `Marina · ${tenancyId}`,
    ownerName: null,
    noticeGateAt: d(gate),
    daysToGate: 0,
    gatePassed: passed,
    renewalDate: d("2027-04-10"),
    currentRent: 90_000,
    gapPct: null,
    valueAtRisk: null,
    isBenchmark: false,
    indexState: "VERIFIED",
    stage: null,
    nextAction: {
      code: "SERVE_NOTICE",
      label: "Serve notice",
      reason: "r",
      urgency: "WARN",
      href: `/renewals/${tenancyId}?view=case`,
      dueAt: d(gate),
      ...action,
    },
  };
}

const empty: DeskInput = { today, pipeline: [], deadlines: [], proofs: [], payments: [] };

describe("buildDesk", () => {
  it("puts our renewal steps on the desk and tenant-held ones under chasing", () => {
    const desk = buildDesk({
      ...empty,
      pipeline: [
        row("t1", { code: "SERVE_NOTICE" }),
        row("t2", { code: "AWAIT_TENANT", label: "Await tenant response" }),
        row("t3", { code: "NO_ACTION", urgency: "NONE" }),
        row("t4", { code: "REVIEW_COMPLETED_CASE" }),
      ],
    });
    expect(desk.mine.map((e) => e.key)).toEqual(["renewal:t1"]);
    expect(desk.chasing.map((e) => [e.key, e.party])).toEqual([["renewal:t2", "Tenant"]]);
  });

  it("marks a notice gate open before service and missed once passed; later steps carry no gate", () => {
    const desk = buildDesk({
      ...empty,
      pipeline: [
        row("open", { code: "SERVE_NOTICE" }),
        row("missed", { code: "CAPTURE_INDEX" }, "2026-12-01", true),
        row("served", { code: "SEND_OFFER" }, "2026-12-01", true),
      ],
    });
    const gate = Object.fromEntries(desk.mine.map((e) => [e.key, [e.gate, e.overdue]]));
    expect(gate["renewal:open"]).toEqual(["OPEN", false]);
    expect(gate["renewal:missed"]).toEqual(["MISSED", true]);
    expect(gate["renewal:served"]).toEqual([null, false]);
    // Overdue first.
    expect(desk.mine[0].key).toBe("renewal:missed");
  });

  it("drops renewal deadlines the pipeline already speaks for, keeps the rest", () => {
    const base = { propertyId: "p1", computedFrom: null, tenancy: { property: { community: "Marina", unitNo: "12" } } };
    const desk = buildDesk({
      ...empty,
      pipeline: [row("t1", { code: "SERVE_NOTICE" })],
      deadlines: [
        { ...base, id: "dup", kind: "NOTICE_GATE", dueAt: d("2027-01-10"), tenancyId: "t1" },
        { ...base, id: "late", kind: "INSURANCE_EXPIRY", dueAt: d("2026-12-01"), tenancyId: "t1" },
        { ...base, id: "soon", kind: "CHEQUE_DUE", dueAt: d("2026-12-20"), tenancyId: "t1" },
        { ...base, id: "gate", kind: "NOTICE_GATE", dueAt: d("2026-12-30"), tenancyId: "t9" },
      ],
    });
    expect(desk.mine.map((e) => e.key)).toContain("deadline:late");
    expect(desk.mine.find((e) => e.key === "deadline:late")?.overdue).toBe(true);
    expect(desk.ahead.map((e) => e.key)).toEqual(["deadline:soon", "deadline:gate"]);
    expect(desk.ahead[1].gate).toBe("OPEN");
    expect([...desk.mine, ...desk.ahead].some((e) => e.key === "deadline:dup")).toBe(false);
  });

  it("chases proofs that went out and late cheques; returned proofs come back to the desk", () => {
    const desk = buildDesk({
      ...empty,
      proofs: [
        { id: "a", title: "DEWA bill", status: "SENT", dueAt: d("2026-12-20"), assignedContactName: "R. Haddad" },
        { id: "b", title: "Insurance", status: "OVERDUE", dueAt: d("2026-12-01"), assignedContactName: "S. Nair" },
        { id: "c", title: "Ejari", status: "SUBMITTED", dueAt: null, assignedContactName: "S. Nair" },
        { id: "z", title: "Old", status: "APPROVED", dueAt: null, assignedContactName: "S. Nair" },
      ],
      payments: [
        { id: "p", seq: 2, dueDate: d("2026-11-16"), amount: 22_500, status: "BOUNCED", tenancy: { property: { id: "pr", community: "Marina", unitNo: "4" } } },
        { id: "q", seq: 3, dueDate: d("2027-02-16"), amount: 22_500, status: "SCHEDULED", tenancy: { property: { id: "pr", community: "Marina", unitNo: "4" } } },
      ],
    });
    expect(desk.chasing.map((e) => e.key)).toEqual(["payment:p", "proof:b", "proof:a"]);
    expect(desk.chasing.find((e) => e.key === "proof:a")?.party).toBe("R. Haddad");
    expect(desk.mine.map((e) => e.key)).toEqual(["proof:c"]);
  });
});

describe("buildDesk · lapsed gate", () => {
  it("reads a REVIEW_CASE past its gate as a missed gate", () => {
    const desk = buildDesk({ ...empty, pipeline: [row("lapsed", { code: "REVIEW_CASE" }, "2026-10-09", true)] });
    expect(desk.mine[0]).toMatchObject({ gate: "MISSED", overdue: true });
  });
});
