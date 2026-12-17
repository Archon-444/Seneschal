import { beforeEach, describe, expect, it, vi } from "vitest";
import * as deadlines from "@/server/services/deadlines";
import { makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as imports from "@/server/services/imports";
import { setPaymentSchedule, transitionPayment } from "@/server/services/payments";
import * as properties from "@/server/services/properties";

// T6.1 ⛔ — commit, partial-conflict commit, rollback restore-of-visibility.

let W: TestActor;

const row = (over: Partial<imports.ImportRowData> = {}): imports.ImportRowData => ({
  community: "Dubai Marina",
  building: "Tower T",
  unitNo: "1204",
  ejariNo: "2025/118402",
  startDate: "2025-09-16",
  endDate: "2026-09-15",
  annualRent: 72000,
  paymentItems: [
    { seq: 1, dueDate: "2025-09-16", amount: 36000, chequeNo: "0001" },
    { seq: 2, dueDate: "2026-03-16", amount: 36000, chequeNo: "0002" },
  ],
  ...over,
});

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Importer");
});

describe("import commit", () => {
  it("creates property, tenancy, payment items, deadlines; writes evidence + audit", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    const committed = await imports.commitImportBatch(W.ctx, batch.id);

    expect(committed!.status).toBe("COMMITTED");
    expect(committed!.rows[0].status).toBe("ACCEPTED");

    const tenancy = await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } });
    expect(tenancy).toBeTruthy();
    expect(tenancy!.source).toBe("EXCEL");
    const deadlineCount = await prisma.deadline.count({
      where: { tenancyId: tenancy!.id, status: "OPEN" },
    });
    expect(deadlineCount).toBe(5); // gate, expiry, renewal, 2 cheques

    const evidence = await prisma.evidenceEvent.findFirst({
      where: { workspaceId: W.workspaceId, type: "IMPORT_COMMITTED", scopeId: batch.id },
    });
    expect(evidence).toBeTruthy();
    const audit = await prisma.auditEvent.findFirst({
      where: { verb: "import.commit", objectId: batch.id },
    });
    expect(audit).toBeTruthy();
  });

  it("blocks invalid mapped values without writing a tenancy, and commits valid siblings", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row({ noticePeriodDays: 0 }) },
      { raw: {}, mapped: row({ ejariNo: "INVALID-DATE", startDate: "2026-02-30" }) },
      { raw: {}, mapped: row({ ejariNo: "VALID", unitNo: "92" }) },
    ]);
    expect(rows.filter((candidate) => candidate.status === "CONFLICT").map((candidate) => candidate.conflictReason))
      .toEqual(expect.arrayContaining([expect.stringContaining("noticePeriodDays"), expect.stringContaining("startDate")]));
    const result = await imports.commitImportBatch(W.ctx, batch.id);
    expect(result.rows.map((candidate) => candidate.status).sort()).toEqual(["ACCEPTED", "CONFLICT", "CONFLICT"]);
    expect(await prisma.tenancy.findMany({ select: { ejariNo: true } })).toEqual([{ ejariNo: "VALID" }]);
  });

  it("blocks overlapping sibling rows for the same new property even with different Ejari numbers", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row() },
      { raw: {}, mapped: row({ ejariNo: "SIBLING", startDate: "2026-06-01", endDate: "2027-05-31" }) },
      { raw: {}, mapped: row({ ejariNo: "OTHER-UNIT", unitNo: "92" }) },
    ]);
    expect(rows.filter((candidate) => candidate.status === "CONFLICT")).toHaveLength(1);
    expect(rows.find((candidate) => candidate.status === "CONFLICT")?.conflictReason).toContain("within batch");
    const result = await imports.commitImportBatch(W.ctx, batch.id);
    expect(result.rows.map((candidate) => candidate.status).sort()).toEqual(["ACCEPTED", "ACCEPTED", "CONFLICT"]);
    expect(await prisma.property.count()).toBe(2);
    expect(await prisma.tenancy.count()).toBe(2);
  });

  it("rechecks conflicts at commit after the batch was previewed", async () => {
    const preview = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, preview.id, [{ raw: {}, mapped: row() }]);
    const newer = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, newer.id, [{ raw: {}, mapped: row({ ejariNo: "NEWER" }) }]);
    await imports.commitImportBatch(W.ctx, newer.id);

    const result = await imports.commitImportBatch(W.ctx, preview.id);
    expect(result.rows[0].status).toBe("CONFLICT");
    expect(result.rows[0].conflictReason).toContain("Overlapping");
    const current = await prisma.tenancy.findMany();
    expect(current.map((tenancy) => tenancy.ejariNo)).toEqual(["NEWER"]);
    expect(await prisma.riskFlag.count({ where: { code: "TENANCY_OVERLAP", scopeType: "TENANCY", scopeId: current[0].id } })).toBe(1);
  });

  it("uses the selected property id rather than the row's labels to check occupancy", async () => {
    const first = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, first.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, first.id);
    const selected = await prisma.property.findFirstOrThrow({});

    const next = await imports.createImportBatch(W.ctx, "EXCEL");
    const [exact] = await imports.addImportRows(W.ctx, next.id, [
      { raw: {}, mapped: row({ ejariNo: "OTHER-EJARI", propertyId: selected.id, unitNo: "Old label" }) },
    ]);
    expect(exact.status).toBe("CONFLICT");
    expect(exact.conflictReason).toContain("Overlapping");
  });

  it("lets only one concurrent submission commit a batch", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    const results = await Promise.allSettled([
      imports.commitImportBatch(W.ctx, batch.id),
      imports.commitImportBatch(W.ctx, batch.id),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await prisma.tenancy.count()).toBe(1);
    expect(await prisma.evidenceEvent.count({ where: { type: "IMPORT_COMMITTED", scopeId: batch.id } })).toBe(1);
  });

  it("serializes overlapping commits across separate batches in the same workspace", async () => {
    const left = await imports.createImportBatch(W.ctx, "EXCEL");
    const right = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, left.id, [{ raw: {}, mapped: row() }]);
    await imports.addImportRows(W.ctx, right.id, [{ raw: {}, mapped: row({ ejariNo: "RIGHT" }) }]);

    const results = await Promise.all([
      imports.commitImportBatch(W.ctx, left.id),
      imports.commitImportBatch(W.ctx, right.id),
    ]);
    expect(results.map((result) => result.rows[0].status).sort()).toEqual(["ACCEPTED", "CONFLICT"]);
    expect(await prisma.tenancy.count()).toBe(1);
  });

  it("leaves the batch retryable when deadline derivation fails", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    const derive = vi.spyOn(deadlines, "regenerateDeadlinesForTenancy").mockRejectedValueOnce(new Error("Derivation failed"));
    try {
      await expect(imports.commitImportBatch(W.ctx, batch.id)).rejects.toThrow("Derivation failed");
    } finally {
      derive.mockRestore();
    }
    expect((await imports.getImportBatch(W.ctx, batch.id)).status).toBe("MAPPED");
    expect(await prisma.tenancy.count()).toBe(0);
    expect(await prisma.property.count()).toBe(0);
    expect(await prisma.paymentItem.count()).toBe(0);
    expect(await prisma.deadline.count()).toBe(0);
    expect(await prisma.evidenceEvent.count({ where: { type: "IMPORT_COMMITTED", scopeId: batch.id } })).toBe(0);
    const retried = await imports.commitImportBatch(W.ctx, batch.id);
    expect(retried.status).toBe("COMMITTED");
    expect(await prisma.deadline.count()).toBe(5);
  });

  it("conflicts block the row, not the batch (partial-conflict commit)", async () => {
    // pre-existing tenancy with the ejariNo
    const first = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, first.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, first.id);

    const second = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = await imports.addImportRows(W.ctx, second.id, [
      { raw: {}, mapped: row() }, // duplicate ejariNo → CONFLICT
      { raw: {}, mapped: row({ ejariNo: "2025/999999", unitNo: "901", startDate: "2025-10-01", endDate: "2026-09-30" }) },
    ]);
    expect(rows.filter((r) => r.status === "CONFLICT")).toHaveLength(1);

    const committed = await imports.commitImportBatch(W.ctx, second.id);
    expect(committed!.status).toBe("COMMITTED");
    const statuses = committed!.rows.map((r) => r.status).sort();
    expect(statuses).toEqual(["ACCEPTED", "CONFLICT"]);

    expect(await prisma.tenancy.count({ where: { ejariNo: "2025/999999" } })).toBe(1);
    // conflicted row created nothing
    expect(await prisma.tenancy.count({ where: { ejariNo: "2025/118402" } })).toBe(1);
  });

  it("detects overlapping tenancy dates for the same property", async () => {
    const first = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, first.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, first.id);

    const second = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = await imports.addImportRows(W.ctx, second.id, [
      // same property, overlapping window, different ejari
      { raw: {}, mapped: row({ ejariNo: "2026/000001", startDate: "2026-06-01", endDate: "2027-05-31" }) },
    ]);
    expect(rows[0].status).toBe("CONFLICT");
    expect(rows[0].conflictReason).toMatch(/Overlapping/);
  });
});

async function reviewedRollback(id: string) {
  const { rollback } = await imports.getImportBatch(W.ctx, id, true);
  expect(rollback?.blockers).toEqual([]);
  return imports.rollbackImportBatch(W.ctx, id, rollback!.key);
}

describe("import rollback", () => {
  it("blocks a stale CSV rollback and a fresh review when a schedule was added after import", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = imports.parseCsvRows([
      imports.CSV_COLUMNS.join(","),
      "Dubai Marina,Tower,201,,2026-06-01,2027-05-31,74000",
    ].join("\n"));
    await imports.addImportRows(W.ctx, batch.id, rows);
    await imports.commitImportBatch(W.ctx, batch.id);
    const { rollback } = await imports.getImportBatch(W.ctx, batch.id, true);
    expect(rollback).toMatchObject({ payments: 0, blockers: [] });
    const tenancy = await prisma.tenancy.findFirstOrThrow({ where: { workspaceId: W.workspaceId } });
    const [payment] = await setPaymentSchedule(W.ctx, tenancy.id, [
      { seq: 1, amount: 74000, dueDate: tenancy.startDate },
    ]);
    await expect(imports.rollbackImportBatch(W.ctx, batch.id, rollback!.key)).rejects.toThrow("payments added after import");
    const current = await imports.getImportBatch(W.ctx, batch.id, true);
    expect(current.status).toBe("COMMITTED");
    expect(current.rollback?.blockers[0]).toContain("payments added after import");
    expect(await prisma.tenancy.findUnique({ where: { id: tenancy.id } })).toMatchObject({ archivedAt: null });
    expect(await prisma.paymentItem.findUnique({ where: { id: payment.id } })).toMatchObject({ status: "SCHEDULED" });
    await transitionPayment(W.ctx, payment.id, "CANCELLED");
    await reviewedRollback(batch.id);
    expect(await prisma.paymentItem.findUnique({ where: { id: payment.id } })).toMatchObject({ status: "CANCELLED" });
  });

  it("keeps a preview read-only and requires a new review when the impact changes", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row({ tenantName: "New tenant" }) }]);
    await imports.commitImportBatch(W.ctx, batch.id);
    const { rollback } = await imports.getImportBatch(W.ctx, batch.id, true);
    expect(rollback).toMatchObject({
      properties: 1, tenancies: 1, contacts: 1, keptContacts: 0,
      payments: 2, deadlines: 5, documents: 0, blockers: [],
    });
    await expect(imports.rollbackImportBatch(W.ctx, batch.id, "")).rejects.toMatchObject({ status: 409 });
    const deadline = await prisma.deadline.findFirstOrThrow({ where: { workspaceId: W.workspaceId } });
    await prisma.deadline.update({ where: { id: deadline.id }, data: { status: "DONE" } });
    await expect(imports.rollbackImportBatch(W.ctx, batch.id, rollback!.key)).rejects.toMatchObject({ status: 409 });
    expect((await imports.getImportBatch(W.ctx, batch.id)).status).toBe("COMMITTED");
    expect(await properties.listProperties(W.ctx)).toHaveLength(1);
    expect(await prisma.evidenceEvent.count({ where: { type: "IMPORT_ROLLED_BACK", scopeId: batch.id } })).toBe(0);
    expect((await imports.getImportBatch(W.ctx, batch.id, true)).rollback?.deadlines).toBe(4);
    await reviewedRollback(batch.id);
    expect((await prisma.deadline.findUniqueOrThrow({ where: { id: deadline.id } })).status).toBe("DONE");
  });

  it("blocks rollback when another tenancy uses an imported property", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, batch.id);
    const { rollback } = await imports.getImportBatch(W.ctx, batch.id, true);
    const next = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, next.id, [{ raw: {}, mapped: row({
      ejariNo: "2026/118402", startDate: "2026-09-16", endDate: "2027-09-15", paymentItems: [],
    }) }]);
    await imports.commitImportBatch(W.ctx, next.id);
    const blocked = await imports.getImportBatch(W.ctx, batch.id, true);
    expect(blocked.rollback?.blockers[0]).toContain("later tenancies");
    await expect(imports.rollbackImportBatch(W.ctx, batch.id, rollback!.key)).rejects.toThrow("later tenancies");
    expect(await properties.listProperties(W.ctx)).toHaveLength(1);
  });

  it("archives created records via createdRecordRefs and restores visibility", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, batch.id);

    expect(await properties.listProperties(W.ctx)).toHaveLength(1);

    const rolled = await reviewedRollback(batch.id);
    expect(rolled!.status).toBe("ROLLED_BACK");

    // default lists hide the archived records (restore-of-visibility)
    expect(await properties.listProperties(W.ctx)).toHaveLength(0);
    // but nothing was hard-deleted — records and evidence remain
    expect(await prisma.property.count({ where: { workspaceId: W.workspaceId } })).toBe(1);
    expect(await prisma.tenancy.count({ where: { workspaceId: W.workspaceId } })).toBe(1);
    const openDeadlines = await prisma.deadline.count({
      where: { workspaceId: W.workspaceId, status: "OPEN" },
    });
    expect(openDeadlines).toBe(0);

    const evidence = await prisma.evidenceEvent.findFirst({
      where: { type: "IMPORT_ROLLED_BACK", scopeId: batch.id },
    });
    expect(evidence).toBeTruthy();

    // a fresh import of the same data succeeds (archived rows don't conflict)
    const again = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = await imports.addImportRows(W.ctx, again.id, [{ raw: {}, mapped: row() }]);
    expect(rows[0].status).toBe("PENDING");
  });

  it("keeps the whole import intact when a payment progressed after commit", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, batch.id);
    const payment = await prisma.paymentItem.findFirstOrThrow({ where: { workspaceId: W.workspaceId } });
    await prisma.paymentItem.update({ where: { id: payment.id }, data: { status: "CLEARED" } });

    const { rollback } = await imports.getImportBatch(W.ctx, batch.id, true);
    expect(rollback?.blockers[0]).toContain("since changed");
    await expect(imports.rollbackImportBatch(W.ctx, batch.id, rollback!.key)).rejects.toThrow("since changed");
    expect(await prisma.importBatch.findUnique({ where: { id: batch.id } })).toMatchObject({ status: "COMMITTED" });
    expect(await prisma.tenancy.findUnique({ where: { id: payment.tenancyId } })).toMatchObject({ archivedAt: null });
    expect(await prisma.paymentItem.findUnique({ where: { id: payment.id } })).toMatchObject({ status: "CLEARED" });
  });

  it("only committed batches roll back; double commit rejected", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await expect(imports.rollbackImportBatch(W.ctx, batch.id)).rejects.toThrow();
    await imports.commitImportBatch(W.ctx, batch.id);
    await expect(imports.commitImportBatch(W.ctx, batch.id)).rejects.toThrow();
  });
});

describe("CSV parsing (T6.2)", () => {
  it("keeps malformed rows visible and refuses to commit new rows added after review", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    const rows = imports.parseCsvRows([
      imports.CSV_COLUMNS.join(","),
      "Dubai Marina,Tower,201,,2026-06-01,2027-05-31,74000",
      "",
      "Dubai Marina,Tower,202,,2026-06-01,2027-05-31,invalid",
    ].join("\r\n"));
    await imports.addImportRows(W.ctx, batch.id, rows);
    const reviewed = await imports.getImportBatch(W.ctx, batch.id);
    expect(reviewed.rows).toContainEqual(expect.objectContaining({
      status: "REJECTED", conflictReason: expect.stringContaining("annualRent"),
      rawJson: expect.objectContaining({ csvLine: 4 }),
    }));
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await expect(imports.commitImportBatch(W.ctx, batch.id, reviewed.reviewKey)).rejects.toMatchObject({ status: 409 });
    expect(await properties.listProperties(W.ctx)).toHaveLength(0);
    const current = await imports.getImportBatch(W.ctx, batch.id);
    const committed = await imports.commitImportBatch(W.ctx, batch.id, current.reviewKey);
    expect(committed.rows.filter((r) => r.status === "ACCEPTED")).toHaveLength(2);
    expect(committed.rows.filter((r) => r.status === "REJECTED")).toHaveLength(1);
  });

  it("keeps commas in quoted spreadsheet fields without shifting later columns", () => {
    const [parsed] = imports.parseCsvRows([
      imports.CSV_COLUMNS.join(","),
      'Dubai Marina,"Heights, Tower ""A""",1204,,2025-09-16,2026-09-15,72000',
    ].join("\n"));
    expect(parsed.mapped).toMatchObject({ building: 'Heights, Tower "A"', unitNo: "1204", annualRent: 72000 });
  });

  it("maps template columns and isolates bad rows", () => {
    const csv = [
      "community,building,unitNo,ejariNo,startDate,endDate,annualRent,depositAmount,noticePeriodDays,tenantName,landlordName,propertyType,bedrooms",
      "Dubai Marina,Marina Heights Tower,1204,2025/118402,2025-09-16,2026-09-15,72000,5000,90,Ricardo Fernandes,Al Noor Properties LLC,apartment,1",
      "Business Bay,Bayview Residence,803,,2025-11-01,2026-10-31,not-a-number,,,Haddad,,apartment,2",
    ].join("\n");
    const rows = imports.parseCsvRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0].mapped?.community).toBe("Dubai Marina");
    expect(rows[0].mapped?.annualRent).toBe(72000);
    expect(rows[1].mapped).toBeNull();
    expect(rows[1].error).toMatch(/annualRent/);
  });
});

describe("import parties", () => {
  it("creates landlord and tenant contacts from names and links them on the tenancy", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row({ landlordName: "Al Noor Properties LLC", tenantName: "Ricardo Fernandes" }) },
    ]);
    await imports.commitImportBatch(W.ctx, batch.id);

    const tenancy = await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } });
    const landlord = await prisma.contact.findUnique({ where: { id: tenancy!.landlordContactId! } });
    const tenant = await prisma.contact.findUnique({ where: { id: tenancy!.tenantContactId! } });
    expect(landlord!.kind).toBe("OWNER");
    expect(landlord!.name).toBe("Al Noor Properties LLC");
    expect(tenant!.kind).toBe("TENANT");
    expect(tenant!.name).toBe("Ricardo Fernandes");
    expect(tenancy!.propertyId).toBeTruthy();
    const property = await prisma.property.findUnique({ where: { id: tenancy!.propertyId } });
    expect(property!.ownerContactId).toBe(landlord!.id);
  });

  it("reuses a unique existing landlord on a second import; rollback archives only newly created parties", async () => {
    const first = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, first.id, [
      { raw: {}, mapped: row({ landlordName: "Al Noor Properties LLC", tenantName: "Ricardo Fernandes" }) },
    ]);
    await imports.commitImportBatch(W.ctx, first.id);
    const firstLandlordId = (await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } }))!.landlordContactId;

    const second = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, second.id, [
      {
        raw: {},
        mapped: row({
          ejariNo: "2026/000002",
          unitNo: "901",
          startDate: "2026-10-01",
          endDate: "2027-09-30",
          landlordName: "al noor properties llc",
          tenantName: "New Tenant",
        }),
      },
    ]);
    await imports.commitImportBatch(W.ctx, second.id);
    const secondTenancy = await prisma.tenancy.findFirst({ where: { ejariNo: "2026/000002" } });
    expect(secondTenancy!.landlordContactId).toBe(firstLandlordId);
    expect(await prisma.contact.count({ where: { workspaceId: W.workspaceId, kind: "OWNER", archivedAt: null } })).toBe(1);

    await reviewedRollback(second.id);
    expect(await prisma.contact.count({ where: { id: firstLandlordId!, archivedAt: null } })).toBe(1);
    const newTenant = await prisma.contact.findFirst({ where: { workspaceId: W.workspaceId, name: "New Tenant" } });
    expect(newTenant!.archivedAt).toBeTruthy();
  });

  it("fills an even cheque split when chequeCount is set and no items were extracted", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row({ paymentItems: [], chequeCount: 4, annualRent: 72000 }) },
    ]);
    await imports.commitImportBatch(W.ctx, batch.id);
    const items = await prisma.paymentItem.findMany({
      where: { tenancy: { ejariNo: "2025/118402" } },
      orderBy: { seq: "asc" },
    });
    expect(items).toHaveLength(4);
    const total = items.reduce((s, i) => s + Number(i.amount), 0);
    expect(total).toBe(72000);
  });
});

// Review findings MEDIUM-6 and MEDIUM-7 on the scan → review → commit path.
// Commit moves the scanned contract document onto the new tenancy, and
// scopeType/scopeId is what decides who can read that file; rollback used to
// leave it pointing at an archived tenancy and never logged the move. Rollback
// also archived every contact the batch created, even one a later live batch
// had since reused.

async function makeContractDoc(batchId: string, fileName = "contract.pdf") {
  return prisma.document.create({
    data: {
      workspaceId: W.workspaceId,
      scopeType: "IMPORT_BATCH",
      scopeId: batchId,
      kind: "TENANCY_CONTRACT",
      fileName,
      mime: "application/pdf",
      sizeBytes: 1024,
      storageKey: `test/${fileName}-${batchId}`,
      sha256: "0".repeat(64),
    },
  });
}

describe("import document scope (MEDIUM-6)", () => {
  it("audits the re-scope on commit and restores the prior scope on rollback", async () => {
    const batch = await imports.createImportBatch(W.ctx, "DOCUMENTS");
    const doc = await makeContractDoc(batch.id);
    await prisma.importBatch.update({ where: { id: batch.id }, data: { fileDocId: doc.id } });
    await imports.addImportRows(W.ctx, batch.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, batch.id);

    const tenancy = await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } });
    const moved = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(moved!.scopeType).toBe("TENANCY");
    expect(moved!.scopeId).toBe(tenancy!.id);

    // security log: the move is attributed and hashed
    const commitAudit = await prisma.auditEvent.findFirst({
      where: { verb: "document.rescope", objectId: doc.id },
      orderBy: { createdAt: "asc" },
    });
    expect(commitAudit).toBeTruthy();
    expect(commitAudit!.payloadHash).toBeTruthy();
    // evidence carries the readable from/to, since AuditEvent stores only a hash
    const commitEvidence = await prisma.evidenceEvent.findFirst({
      where: { type: "IMPORT_COMMITTED", scopeId: batch.id },
    });
    expect(commitEvidence!.payload).toMatchObject({
      documentRescopes: [
        {
          documentId: doc.id,
          from: { scopeType: "IMPORT_BATCH", scopeId: batch.id },
          to: { scopeType: "TENANCY", scopeId: tenancy!.id },
        },
      ],
    });

    await reviewedRollback(batch.id);

    const restored = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(restored!.scopeType).toBe("IMPORT_BATCH");
    expect(restored!.scopeId).toBe(batch.id);
    // the undo is logged too, so the file's readability history is complete
    const audits = await prisma.auditEvent.findMany({
      where: { verb: "document.rescope", objectId: doc.id },
      orderBy: { createdAt: "asc" },
    });
    expect(audits).toHaveLength(2);
    const rollbackEvidence = await prisma.evidenceEvent.findFirst({
      where: { type: "IMPORT_ROLLED_BACK", scopeId: batch.id },
    });
    expect(rollbackEvidence!.payload).toMatchObject({
      documentRescopes: [
        {
          documentId: doc.id,
          from: { scopeType: "TENANCY", scopeId: tenancy!.id },
          to: { scopeType: "IMPORT_BATCH", scopeId: batch.id },
        },
      ],
    });
  });

  it("refuses to steal a document already attached to another tenancy", async () => {
    const first = await imports.createImportBatch(W.ctx, "DOCUMENTS");
    const doc = await makeContractDoc(first.id);
    await prisma.importBatch.update({ where: { id: first.id }, data: { fileDocId: doc.id } });
    await imports.addImportRows(W.ctx, first.id, [{ raw: {}, mapped: row() }]);
    await imports.commitImportBatch(W.ctx, first.id);
    const firstTenancy = await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } });

    // a second batch pointed at the same already-attached document
    const second = await imports.createImportBatch(W.ctx, "DOCUMENTS");
    await prisma.importBatch.update({ where: { id: second.id }, data: { fileDocId: doc.id } });
    await imports.addImportRows(W.ctx, second.id, [
      {
        raw: {},
        mapped: row({ ejariNo: "2026/000077", unitNo: "902", startDate: "2026-10-01", endDate: "2027-09-30" }),
      },
    ]);
    await expect(imports.commitImportBatch(W.ctx, second.id)).rejects.toMatchObject({ status: 422 });

    // the first tenancy keeps its evidence and the failed commit created nothing
    const still = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(still!.scopeId).toBe(firstTenancy!.id);
    expect(await prisma.tenancy.count({ where: { ejariNo: "2026/000077" } })).toBe(0);
  });
});

describe("import rollback contact safety (MEDIUM-7)", () => {
  it("keeps a contact a later live batch still references, and says so on the evidence event", async () => {
    const first = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, first.id, [
      { raw: {}, mapped: row({ landlordName: "Al Noor Properties LLC", tenantName: "Ricardo Fernandes" }) },
    ]);
    await imports.commitImportBatch(W.ctx, first.id);
    const landlordId = (await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } }))!
      .landlordContactId!;

    // a second batch reuses that landlord and stays committed
    const second = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, second.id, [
      {
        raw: {},
        mapped: row({
          ejariNo: "2026/000002",
          unitNo: "901",
          startDate: "2026-10-01",
          endDate: "2027-09-30",
          landlordName: "al noor properties llc",
          tenantName: "New Tenant",
        }),
      },
    ]);
    await imports.commitImportBatch(W.ctx, second.id);
    expect((await prisma.tenancy.findFirst({ where: { ejariNo: "2026/000002" } }))!.landlordContactId)
      .toBe(landlordId);

    // rolling back the batch that CREATED the landlord must not blank the
    // second tenancy's counterparty
    const { rollback } = await imports.getImportBatch(W.ctx, first.id, true);
    expect(rollback).toMatchObject({ keptContacts: 1, contacts: 1, blockers: [] });
    await reviewedRollback(first.id);

    const landlord = await prisma.contact.findUnique({ where: { id: landlordId } });
    expect(landlord!.archivedAt).toBeNull();
    // the tenant only this batch used is still archived
    const tenant = await prisma.contact.findFirst({
      where: { workspaceId: W.workspaceId, name: "Ricardo Fernandes" },
    });
    expect(tenant!.archivedAt).toBeTruthy();

    const evidence = await prisma.evidenceEvent.findFirst({
      where: { type: "IMPORT_ROLLED_BACK", scopeId: first.id },
    });
    const kept = (evidence!.payload as { keptContacts: { id: string; referencedBy: string[] }[] })
      .keptContacts;
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe(landlordId);
    // the second batch's own property and tenancy are both live referrers
    expect(kept[0].referencedBy).toEqual(expect.arrayContaining(["Property", "Tenancy"]));
  });

  it("still archives a contact only this batch used", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row({ landlordName: "Sole Use LLC", tenantName: "Sole Tenant" }) },
    ]);
    await imports.commitImportBatch(W.ctx, batch.id);
    await reviewedRollback(batch.id);

    for (const name of ["Sole Use LLC", "Sole Tenant"]) {
      const c = await prisma.contact.findFirst({ where: { workspaceId: W.workspaceId, name } });
      expect(c!.archivedAt).toBeTruthy();
    }
    const evidence = await prisma.evidenceEvent.findFirst({
      where: { type: "IMPORT_ROLLED_BACK", scopeId: batch.id },
    });
    expect(evidence!.payload).toMatchObject({ keptContacts: [] });
  });

  it("keeps a contact an operator attached elsewhere, outside any import", async () => {
    const batch = await imports.createImportBatch(W.ctx, "EXCEL");
    await imports.addImportRows(W.ctx, batch.id, [
      { raw: {}, mapped: row({ landlordName: "Attached Elsewhere LLC", tenantName: "Passing Tenant" }) },
    ]);
    await imports.commitImportBatch(W.ctx, batch.id);
    const landlordId = (await prisma.tenancy.findFirst({ where: { ejariNo: "2025/118402" } }))!
      .landlordContactId!;

    // a proof request assigned to that contact — no Property or Tenancy involved
    await prisma.proofRequest.create({
      data: {
        workspaceId: W.workspaceId,
        scopeType: "WORKSPACE",
        scopeId: null,
        title: "Ownership evidence",
        requiredEvidence: "Title deed",
        assignedContactId: landlordId,
        createdById: W.userId,
      },
    });

    await reviewedRollback(batch.id);
    const landlord = await prisma.contact.findUnique({ where: { id: landlordId } });
    expect(landlord!.archivedAt).toBeNull();
  });
});
