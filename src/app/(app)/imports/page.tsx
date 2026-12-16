import Link from "next/link";
import { extractionModeForWorkspace } from "@/server/config/extractionAvailability";
import { hasCapability } from "@/server/authz";
import { requireCtx } from "@/server/auth/request";
import { listImportBatches } from "@/server/services/imports";
import { listExtractionJobs } from "@/server/services/extraction";
import { formatDubaiDate } from "@/server/calculators/dates";
import { Badge, Button, Card, EmptyState, Field, PageHeader, Table, Td } from "@/components/ui";
import { importCsvAction } from "../actions";
import { UploadForm } from "../properties/[id]/UploadForm";

export default async function ImportsPage() {
  const ctx = await requireCtx();
  const [batches, jobs] = await Promise.all([listImportBatches(ctx), listExtractionJobs(ctx)]);
  const mode = hasCapability(ctx, "documents.write") ? extractionModeForWorkspace(ctx.workspaceId) : "disabled";
  const reviewable = jobs.filter((j) => j.status === "EXTRACTED" || j.status === "REVIEWING");

  return (
    <>
      <PageHeader
        title="Import tenancies"
        subtitle="Enter one tenancy manually, or bring in several from a CSV."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-3 text-[15px] font-semibold text-navy-900">Add a tenancy manually</h2>
          <p className="mb-3 text-sm text-navy-700">
            Enter the property, parties and lease dates.
          </p>
          <Link href="/onboarding/new" className="inline-flex min-h-10 items-center font-semibold text-navy-900 underline underline-offset-4">
            Add tenancy
          </Link>
        </Card>
        <Card className="min-w-0">
          <h2 className="mb-3 text-[15px] font-semibold text-navy-900">CSV import</h2>
          <p className="mb-2 text-xs text-navy-500">
            Export spreadsheets as CSV with these exact column names. You can review each row before saving.
          </p>
          <div className="mb-3 flex flex-wrap gap-1">
            {[
              "community",
              "building",
              "unitNo",
              "ejariNo",
              "startDate",
              "endDate",
              "annualRent",
              "depositAmount",
              "noticePeriodDays",
              "tenantName",
              "landlordName",
              "propertyType",
              "bedrooms",
            ].map((col) => (
              <code
                key={col}
                className="figure rounded border border-line bg-ivory-100 px-1.5 py-0.5 text-[11px] text-navy-700"
              >
                {col}
              </code>
            ))}
          </div>
          <form action={importCsvAction} className="flex flex-wrap items-end gap-3 [&>label]:min-w-0 [&>label]:max-w-full [&>label]:flex-[1_1_15rem]">
            <Field label="CSV file">
              <input type="file" name="file" accept=".csv" required className="block w-full min-w-0 max-w-full text-sm" />
            </Field>
            <Button type="submit" variant="secondary">Upload CSV</Button>
          </form>
        </Card>
      </div>

      {mode === "disabled" ? (
        <p className="mt-4 text-sm text-navy-700">Document extraction isn’t available here. Use manual entry or CSV import.</p>
      ) : (
        <div className="mt-6">
          <Card className="min-w-0">
            <h2 className="mb-3 text-[15px] font-semibold text-navy-900">
              {mode === "mock" ? "Try extraction with a sample document" : "Extract fields from a document"}
            </h2>
            <p className="mb-3 text-sm text-navy-700">
              {mode === "mock"
                ? "Sample mode replays recorded results from demo fixtures. Don’t upload real contracts here."
                : "Upload a tenancy contract or Ejari certificate and review the suggested fields before confirming."}
            </p>
            <UploadForm
              scopeType="WORKSPACE"
              scopeId={ctx.workspaceId}
              back="/imports"
              extractDefault
              extractLimitMb={mode === "mock" ? undefined : 10}
              defaultKind="TENANCY_CONTRACT"
            />
          </Card>
        </div>
      )}

      {reviewable.length > 0 && (
        <>
          <h2 className="font-semibold mt-8 mb-3 text-xl text-navy-900">Awaiting review</h2>
          <Table headers={["Created", "Model", "Status", ""]}>
            {reviewable.map((j) => (
              <tr key={j.id}>
                <Td className="figure">{formatDubaiDate(j.createdAt)}</Td>
                <Td className="text-xs">{j.model ?? "—"}</Td>
                <Td><Badge value={j.status} /></Td>
                <Td>
                  <Link href={`/imports/review/${j.id}`} className="text-sm text-navy-500 underline-offset-2 hover:underline">
                    Review fields →
                  </Link>
                </Td>
              </tr>
            ))}
          </Table>
        </>
      )}

      <h2 className="font-semibold mt-8 mb-3 text-xl text-navy-900">Batches</h2>
      {batches.length === 0 ? (
        <EmptyState message="No import batches yet." />
      ) : (
        <Table headers={["Created", "Source", "Rows", "Status", ""]}>
          {batches.map((b) => (
            <tr key={b.id}>
              <Td className="figure">{formatDubaiDate(b.createdAt)}</Td>
              <Td>{b.source}</Td>
              <Td className="figure">{b.rows.length}</Td>
              <Td><Badge value={b.status} /></Td>
              <Td>
                <Link href={`/imports/${b.id}`} className="text-sm text-navy-500 underline-offset-2 hover:underline">
                  Open →
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
