import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as documents from "@/server/services/documents";
import * as extraction from "@/server/services/extraction";
import type { ImportRowData } from "@/server/services/imports";

// T6.3/T6.4 ⛔ — extraction harness vs ground truth. The mock provider replays
// recorded outputs (allowed in CI); the harness asserts field accuracy ≥90%
// on the clean contract and that NOTHING writes without explicit confirm (P11).

interface GroundTruthFixture {
  id: string;
  expected: Record<string, unknown>;
  derived?: Record<string, unknown>;
  expectedRiskFlags?: string[];
}

const groundTruth = JSON.parse(
  readFileSync(join(process.cwd(), "fixtures", "ground-truth.json"), "utf8"),
) as { fixtures: GroundTruthFixture[] };

let W: TestActor;

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Extraction WS");
});

async function uploadFixture(fixtureId: string, kind: "TENANCY_CONTRACT" | "EJARI_CERTIFICATE" = "TENANCY_CONTRACT") {
  const pdf = readFileSync(join(process.cwd(), "fixtures", "pdf", `${fixtureId}.pdf`));
  return documents.uploadDocument(W.ctx, {
    scopeType: "WORKSPACE",
    kind,
    fileName: `${fixtureId}.pdf`,
    mime: "application/pdf",
    data: pdf,
  });
}

describe("Ejari scans", () => {
  it("rejects unrelated, inaccessible, attached and archived documents before scheduling a scan", async () => {
    const other = await makeWorkspace("Other");
    const auditor = await addMember(W.workspaceId, "AUDITOR");
    const contract = await uploadFixture("fixture-1-contract-marina");
    const ejari = await uploadFixture("fixture-3-ejari-certificate", "EJARI_CERTIFICATE");
    await expect(extraction.scanEjari(W.ctx, contract.id)).rejects.toThrow(/certificate/i);
    await expect(extraction.scanEjari(other.ctx, ejari.id)).rejects.toThrow();
    await expect(extraction.scanEjari(auditor.ctx, ejari.id)).rejects.toThrow();
    await documents.archiveDocument(W.ctx, ejari.id);
    await expect(extraction.scanEjari(W.ctx, ejari.id)).rejects.toThrow();
    const attached = await uploadFixture("fixture-3-ejari-certificate", "EJARI_CERTIFICATE");
    await prisma.document.update({ where: { id: attached.id }, data: { scopeType: "TENANCY", scopeId: crypto.randomUUID() } });
    await expect(extraction.scanEjari(W.ctx, attached.id)).rejects.toThrow(/attached/i);
    expect(await prisma.extractionJob.count()).toBe(0);
  });

  it("can read actual document bytes with general extraction disabled", async () => {
    vi.stubEnv("EXTRACTION_PROVIDER", "");
    try {
      const doc = await uploadFixture("fixture-3-ejari-certificate", "EJARI_CERTIFICATE");
      await expect(extraction.createExtractionJob(W.ctx, doc.id)).rejects.toThrow(/available/i);
      const id = await extraction.scanEjari(W.ctx, doc.id);
      const job = await extraction.getExtractionJob(W.ctx, id);
      expect(job.status).toBe("EXTRACTED");
      expect(job.model).toBe("ejari-ocr-v1");
      const fields = job.rawOutput as unknown as extraction.ExtractionFields;
      expect(fields.ejariNo.value).toBe("2025/118402");
      expect(fields.annualRent.value).toBe(72000);
      expect(await prisma.tenancy.count()).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 45_000);

  it("maps the recorded certificate reference into Ejari no with its original evidence", async () => {
    const doc = await uploadFixture("fixture-3-ejari-certificate", "EJARI_CERTIFICATE");
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;
    expect(fields.ejariNo.value).toBe("2025/118402");
    expect(fields.ejariNo).toEqual(fields.certificateNo);
  });
});

function accuracy(fields: extraction.ExtractionFields, expected: Record<string, unknown>) {
  const keys = Object.keys(expected);
  let hits = 0;
  for (const key of keys) {
    const got = fields[key]?.value;
    if (JSON.stringify(got) === JSON.stringify(expected[key])) hits++;
  }
  return { hits, total: keys.length, ratio: hits / keys.length };
}

describe("extraction vs ground truth", () => {
  it("fixture 1 (clean contract) reaches ≥90% field accuracy", async () => {
    const fixture = groundTruth.fixtures.find((f) => f.id === "fixture-1-contract-marina")!;
    const doc = await uploadFixture(fixture.id);
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);

    expect(done!.status).toBe("EXTRACTED");
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;
    const { ratio } = accuracy(fields, fixture.expected);
    expect(ratio).toBeGreaterThanOrEqual(0.9);

    // every field carries confidence — 100% human-review coverage material
    for (const f of Object.values(fields)) {
      expect(f.confidence).toBeGreaterThan(0);
      expect(f.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("fixture 2 captures the 60-day override and missing Ejari", async () => {
    const fixture = groundTruth.fixtures.find((f) => f.id === "fixture-2-contract-bayview-override")!;
    const doc = await uploadFixture(fixture.id);
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;

    expect(fields.noticePeriodDays.value).toBe(60);
    expect(fields.ejariNo.value).toBeNull();
    const { ratio } = accuracy(fields, fixture.expected);
    expect(ratio).toBeGreaterThanOrEqual(0.9);
  });

  it("P11: extraction alone writes NOTHING to trusted records", async () => {
    const doc = await uploadFixture("fixture-1-contract-marina");
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    await extraction.runExtraction(job.id);

    expect(await prisma.tenancy.count({ where: { workspaceId: W.workspaceId } })).toBe(0);
    expect(await prisma.property.count({ where: { workspaceId: W.workspaceId } })).toBe(0);
    expect(await prisma.paymentItem.count({ where: { workspaceId: W.workspaceId } })).toBe(0);
    expect(await prisma.contact.count({ where: { workspaceId: W.workspaceId } })).toBe(0);
  });

  it("review+confirm commits through ImportBatch; evidence trail complete", async () => {
    const doc = await uploadFixture("fixture-2-contract-bayview-override");
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;

    // reviewer confirms fields (correcting one to exercise FIELD_CORRECTED)
    const reviewed: ImportRowData = {
      community: String(fields.community.value),
      building: String(fields.building.value),
      unitNo: "803-A", // human correction
      ejariNo: undefined,
      startDate: String(fields.startDate.value),
      endDate: String(fields.endDate.value),
      annualRent: Number(fields.annualRent.value),
      depositAmount: Number(fields.depositAmount.value),
      noticePeriodDays: Number(fields.noticePeriodDays.value),
      landlordName: String(fields.landlordName.value),
      tenantName: String(fields.tenantName.value),
      paymentItems: (fields.paymentItems.value as ImportRowData["paymentItems"]) ?? [],
    };
    const { batch } = await extraction.reviewAndCommit(W.ctx, job.id, reviewed, {
      unitNo: { from: "803", to: "803-A" },
    });
    expect(batch!.status).toBe("COMMITTED");

    const tenancy = await prisma.tenancy.findFirst({
      where: { workspaceId: W.workspaceId },
      include: { property: true },
    });
    expect(tenancy).toBeTruthy();
    expect(tenancy!.noticePeriodDays).toBe(60);
    expect(tenancy!.source).toBe("OCR");
    expect(tenancy!.contractDocId).toBe(doc.id);
    expect(tenancy!.landlordContactId).toBeTruthy();
    expect(tenancy!.tenantContactId).toBeTruthy();

    const landlord = await prisma.contact.findUnique({ where: { id: tenancy!.landlordContactId! } });
    expect(landlord!.kind).toBe("OWNER");
    expect(landlord!.name).toBe("Lumina Real Estate Investments FZ-LLC");
    const tenant = await prisma.contact.findUnique({ where: { id: tenancy!.tenantContactId! } });
    expect(tenant!.kind).toBe("TENANT");
    expect(tenant!.name).toBe("Amal & Mazen Haddad");

    const attached = await prisma.document.findUnique({ where: { id: doc.id } });
    expect(attached!.scopeType).toBe("TENANCY");
    expect(attached!.scopeId).toBe(tenancy!.id);

    // derived: notice gate per ground truth (2026-09-01)
    const gate = await prisma.deadline.findFirst({
      where: { tenancyId: tenancy!.id, kind: "NOTICE_GATE", status: "OPEN" },
    });
    expect(gate!.dueAt.toISOString().slice(0, 10)).toBe("2026-09-01");

    // expected risk flag from ground truth: MISSING_EJARI
    const flag = await prisma.riskFlag.findFirst({
      where: { scopeId: tenancy!.id, code: "MISSING_EJARI", status: "OPEN" },
    });
    expect(flag).toBeTruthy();

    // evidence: extracted → corrected → confirmed → committed
    const types = (
      await prisma.evidenceEvent.findMany({
        where: { workspaceId: W.workspaceId, type: { in: ["FIELD_EXTRACTED", "FIELD_CORRECTED", "FIELD_CONFIRMED", "IMPORT_COMMITTED"] } },
      })
    ).map((e) => e.type);
    expect(types).toContain("FIELD_EXTRACTED");
    expect(types).toContain("FIELD_CORRECTED");
    expect(types).toContain("FIELD_CONFIRMED");
    expect(types).toContain("IMPORT_COMMITTED");

    const updatedJob = await prisma.extractionJob.findUnique({ where: { id: job.id } });
    expect(updatedJob!.status).toBe("COMMITTED");
    expect(updatedJob!.reviewedById).toBe(W.ctx.userId);
  });

  it("remaining fixtures replay against ground truth (cross-check corpus)", async () => {
    for (const fixtureId of [
      "fixture-3-ejari-certificate",
      "fixture-5-quotation",
      "fixture-6-invoice-mismatch",
    ]) {
      const fixture = groundTruth.fixtures.find((f) => f.id === fixtureId)!;
      const doc = await uploadFixture(fixtureId);
      const job = await extraction.createExtractionJob(W.ctx, doc.id);
      const done = await extraction.runExtraction(job.id);
      const fields = done!.rawOutput as unknown as extraction.ExtractionFields;
      const { ratio } = accuracy(fields, fixture.expected);
      expect(ratio, fixtureId).toBeGreaterThanOrEqual(0.9);
    }
  });

  it("invoice/quote mismatch surfaces both amounts for review, never auto-approves", async () => {
    const quoteDoc = await uploadFixture("fixture-5-quotation");
    const invoiceDoc = await uploadFixture("fixture-6-invoice-mismatch");
    const quoteJob = await extraction.createExtractionJob(W.ctx, quoteDoc.id);
    const invoiceJob = await extraction.createExtractionJob(W.ctx, invoiceDoc.id);
    const quote = (await extraction.runExtraction(quoteJob.id))!.rawOutput as unknown as extraction.ExtractionFields;
    const invoice = (await extraction.runExtraction(invoiceJob.id))!.rawOutput as unknown as extraction.ExtractionFields;

    expect(quote.quoteRef.value).toBe(invoice.quoteRef.value); // linked via Q ref
    expect(quote.amount.value).not.toBe(invoice.amount.value); // delta visible
    // both jobs sit in EXTRACTED awaiting human review
    expect((await prisma.extractionJob.findUnique({ where: { id: quoteJob.id } }))!.status).toBe("EXTRACTED");
    expect((await prisma.extractionJob.findUnique({ where: { id: invoiceJob.id } }))!.status).toBe("EXTRACTED");
    expect(extraction.isTenancyShapedExtraction(quote)).toBe(false);
    expect(extraction.isTenancyShapedExtraction(invoice)).toBe(false);
  });

  it("refuses to commit a quotation as a tenancy, even if the caller supplies lease fields", async () => {
    // The predicate used to be consulted only when rendering the review page, so
    // anything that could POST the action bypassed it. A caller that fills in a
    // plausible term must still be refused when the SOURCE DOCUMENT is a quote.
    const quoteDoc = await uploadFixture("fixture-5-quotation");
    const quoteJob = await extraction.createExtractionJob(W.ctx, quoteDoc.id);
    await extraction.runExtraction(quoteJob.id);

    const reviewed: ImportRowData = {
      community: "Dubai Marina",
      startDate: "2025-09-16",
      endDate: "2026-09-15",
      annualRent: 72000,
    };

    await expect(extraction.reviewAndCommit(W.ctx, quoteJob.id, reviewed)).rejects.toMatchObject({
      status: 422,
    });
    expect(await prisma.tenancy.count()).toBe(0);
    expect(await prisma.property.count()).toBe(0);
  });

  it("reuses a unique same-kind contact instead of duplicating the landlord", async () => {
    const existing = await prisma.contact.create({
      data: {
        workspaceId: W.workspaceId,
        kind: "OWNER",
        name: "Al Noor Properties LLC",
      },
    });
    const doc = await uploadFixture("fixture-1-contract-marina");
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;
    const { tenancyId } = await extraction.reviewAndCommit(W.ctx, job.id, {
      community: String(fields.community.value),
      building: String(fields.building.value),
      unitNo: String(fields.unitNo.value),
      startDate: String(fields.startDate.value),
      endDate: String(fields.endDate.value),
      annualRent: Number(fields.annualRent.value),
      landlordName: "AL NOOR PROPERTIES LLC",
      tenantName: String(fields.tenantName.value),
      paymentItems: (fields.paymentItems.value as ImportRowData["paymentItems"]) ?? [],
    });
    const tenancy = await prisma.tenancy.findUnique({ where: { id: tenancyId } });
    expect(tenancy!.landlordContactId).toBe(existing.id);
    expect(await prisma.contact.count({ where: { workspaceId: W.workspaceId, kind: "OWNER" } })).toBe(1);
  });

  it("leaves the job reviewable when commit would conflict", async () => {
    const doc = await uploadFixture("fixture-1-contract-marina");
    const job = await extraction.createExtractionJob(W.ctx, doc.id);
    const done = await extraction.runExtraction(job.id);
    const fields = done!.rawOutput as unknown as extraction.ExtractionFields;
    const row: ImportRowData = {
      community: String(fields.community.value),
      building: String(fields.building.value),
      unitNo: String(fields.unitNo.value),
      ejariNo: String(fields.ejariNo.value),
      startDate: String(fields.startDate.value),
      endDate: String(fields.endDate.value),
      annualRent: Number(fields.annualRent.value),
      landlordName: String(fields.landlordName.value),
      tenantName: String(fields.tenantName.value),
    };
    await extraction.reviewAndCommit(W.ctx, job.id, row);

    const doc2 = await uploadFixture("fixture-1-contract-marina");
    const job2 = await extraction.createExtractionJob(W.ctx, doc2.id);
    await extraction.runExtraction(job2.id);
    await expect(extraction.reviewAndCommit(W.ctx, job2.id, row)).rejects.toThrow(/Duplicate ejariNo/);
    expect((await prisma.extractionJob.findUnique({ where: { id: job2.id } }))!.status).toBe("EXTRACTED");
  });
});
