import { EJARI_MODEL } from "@/server/extraction/ejariFields";
import { CREATE_NEW_CONTACT } from "@/server/services/imports";
import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import {
  getExtractionJob,
  isTenancyShapedExtraction,
  type ExtractedField,
  type ExtractionFields,
} from "@/server/services/extraction";
import { getDocument } from "@/server/services/documents";
import { listContacts } from "@/server/services/contacts";
import { listClients } from "@/server/services/clients";
import { listProperties } from "@/server/services/properties";
import { normalizePartyName } from "@/server/services/imports";
import { Callout, Chip, RecordField, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";

import { ExtractionReviewForm } from "./ExtractionReviewForm";
import { rejectExtractionFormAction } from "./actions";

const inputClass = `${recordInputClass} max-sm:!h-11`;

// Extraction review is the OCR onboarding gate: proposed landlord, tenant, asset
// and term, with existing-record matching. AI proposes; confirm writes the tenancy.

function confidenceTone(c: number | undefined): string {
  if (c == null) return "text-ink-muted";
  const pct = Math.round(c * 100);
  if (pct >= 95) return "text-onfile";
  if (pct >= 85) return "text-pending";
  return "text-gap";
}

function fieldValue(field: ExtractedField | undefined): string {
  if (field?.value == null) return "";
  return String(field.value);
}

function uniqueByName<T extends { name: string }>(rows: T[], name: string): T | undefined {
  const n = normalizePartyName(name);
  if (!n) return undefined;
  const hits = rows.filter((r) => normalizePartyName(r.name) === n);
  return hits.length === 1 ? hits[0] : undefined;
}

function ProposedField({
  name,
  label,
  field,
  type,
  required,
  defaultValue,
  placeholder,
  step,
}: {
  name: string;
  label: string;
  field?: ExtractedField;
  type?: string;
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  step?: string;
}) {
  const value = defaultValue ?? fieldValue(field);
  return (
    <div className="min-w-0">
      <RecordField label={label} required={required} className="!min-w-0">
        <input
          name={name}
          type={type ?? "text"}
          required={required}
          step={step ?? (type === "number" ? "any" : undefined)}
          defaultValue={value}
          placeholder={placeholder}
          aria-describedby={`${name}-source`}
          className={`${inputClass} ${type === "date" || type === "number" ? "figure" : ""}`}
        />
      </RecordField>
      <p id={`${name}-source`} className="mt-1 text-xs leading-relaxed text-ink-muted [overflow-wrap:anywhere]">
        {field && (
          <span className={`figure mr-2 font-medium ${confidenceTone(field.confidence)}`}>
            {Math.round(field.confidence * 100)}%<span className="sr-only"> confidence</span>
          </span>
        )}
        {field?.source ? `“${field.source}”` : field ? "No source excerpt." : required ? "Enter the value from the document." : "No value found."}
      </p>
    </div>
  );
}

export default async function ExtractionReviewPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  const ctx = await requireCtx();

  let job;
  try {
    job = await getExtractionJob(ctx, jobId);
  } catch {
    notFound();
  }
  const back = <RecordLinkButton href="/imports" variant="quiet" className="mb-2">← Import tenancies</RecordLinkButton>;
  const localScan = job.model === EJARI_MODEL;
  if (localScan && job.status === "FAILED") {
    return (
      <RecordScope>
        {back}
        <WorkspaceHeader title="We couldn’t read this certificate" summary="No tenancy was created. The original file remains in the vault." />
        <Sheet className="max-w-3xl">
          <SheetHeading>Check the scan</SheetHeading>
          <SheetNote>Use an upright, clear copy of one Ejari certificate with English labels, up to two pages. Include the registration number, dates and rent. Remove any PDF password first.</SheetNote>
          <div className="mt-4 flex flex-wrap gap-3">
            <RecordLinkButton href="/onboarding/new">Enter tenancy manually</RecordLinkButton>
            <RecordLinkButton variant="secondary" href={`/vault/${job.documentId}`}>Check original file</RecordLinkButton>
          </div>
        </Sheet>
      </RecordScope>
    );
  }
  if (job.status !== "EXTRACTED" && job.status !== "REVIEWING") {
    return (
      <RecordScope>
        {back}
        <WorkspaceHeader title="Extraction job" summary={`This job is ${job.status.toLowerCase()}. Review is unavailable.`} />
      </RecordScope>
    );
  }

  const fields = (job.rawOutput ?? {}) as unknown as ExtractionFields;
  const doc = await getDocument(ctx, job.documentId);
  const source = (
    <span className="[overflow-wrap:anywhere]">
      <a href={`/vault/${doc.id}`} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 max-w-full items-center font-medium text-ink underline underline-offset-4 sm:min-h-7">
        {doc.fileName}<span className="sr-only"> (opens in a new tab)</span>
      </a>
      {localScan ? " · Ejari scan" : job.model && ` · ${job.model}`}
    </span>
  );
  const sample = job.model?.startsWith("mock-");
  if (!isTenancyShapedExtraction(fields)) {
    return (
      <RecordScope>
        {back}
        <WorkspaceHeader title="Not a tenancy document" summary={source} />
        <Sheet className="max-w-3xl">
          <SheetHeading>Supporting evidence</SheetHeading>
          <SheetNote>{sample && "Sample mode uses recorded results. "}No lease term or Ejari number was found. The document can stay in the vault without creating a tenancy.</SheetNote>
          <form action={rejectExtractionFormAction} className="mt-4 flex flex-wrap gap-3">
            <input type="hidden" name="jobId" value={jobId} />
            <RecordLinkButton href={`/vault/${doc.id}`}>Open in vault</RecordLinkButton>
            <RecordSubmitButton variant="danger" pendingLabel="Rejecting…">Reject extraction</RecordSubmitButton>
          </form>
        </Sheet>
      </RecordScope>
    );
  }

  const [contacts, clients, properties] = await Promise.all([listContacts(ctx), listClients(ctx), listProperties(ctx)]);
  const owners = contacts.filter((c) => c.kind === "OWNER" || c.kind === "CLIENT");
  const tenants = contacts.filter((c) => c.kind === "TENANT");
  const landlordName = fieldValue(fields.landlordName);
  const tenantName = fieldValue(fields.tenantName);
  const landlordMatch = uniqueByName(owners, landlordName);
  const tenantMatch = uniqueByName(tenants, tenantName);

  const community = fieldValue(fields.community);
  const building = fieldValue(fields.building);
  const unitNo = fieldValue(fields.unitNo);
  const propertyMatch = properties.find(
    (p) =>
      p.community.trim().toLowerCase() === community.trim().toLowerCase() &&
      (p.building ?? "") === building &&
      (p.unitNo ?? "") === unitNo,
  );
  const defaultClientId =
    propertyMatch?.clientPrincipalId ?? (clients.length === 1 ? clients[0].id : "");

  const paymentItems = (fields.paymentItems?.value ?? []) as {
    seq: number;
    dueDate: string;
    amount: number;
    instrument?: string;
    chequeNo?: string;
    bank?: string;
  }[];

  return (
    <RecordScope>
      {back}
      <WorkspaceHeader title="Review extracted tenancy" summary={source} />
      {sample && (
        <div className="mb-4">
          <Callout role="note" tone="pending" title="Sample extraction">
            These suggestions come from a recorded demo. Confirming creates records in this workspace.
          </Callout>
        </div>
      )}
      <div className="mb-4 rounded-md border border-sheet-line bg-white px-5 pt-4 sm:px-6">
        <SheetHeading>Check against the source</SheetHeading>
        <SheetNote>{localScan
          ? "Check names, dates, rent and the Ejari number against the original. Percentages describe text recognition only. Fill in any missing fields."
          : "Compare each suggestion with the document. The percentage shows extraction confidence."}</SheetNote>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          <Chip tone="onfile">95% or higher · Verify</Chip>
          <Chip tone="pending">85–94% · Check closely</Chip>
          <Chip tone="gap">Below 85% · Check for errors</Chip>
        </div>
        <nav aria-label="Review sections" className="mt-3 flex flex-wrap gap-x-5 border-t border-rule">
          {["Parties", "Property", "Contract", "Payments"].map((section, i) => (
            <a key={section} href={`#review-${i}`} className="inline-flex min-h-11 items-center gap-2 text-[13px] font-medium underline-offset-4 hover:underline">
              <span className="figure text-ink-muted">{i + 1}</span>{section}
            </a>
          ))}
        </nav>
      </div>
      <ExtractionReviewForm jobId={jobId} sample={sample}>
        <Sheet label="Landlord and tenant">
          <h2 id="review-0" tabIndex={-1} className="mb-2 scroll-mt-24 font-slab text-[19px] font-semibold">Landlord and tenant</h2>
          <SheetNote className="mb-4">Check the suggested contacts. Choose “Create new” to use the details below for a new contact.</SheetNote>
          <div className="grid gap-8 lg:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-3 text-sm font-semibold text-ink">Landlord · owner / lessor</h3>
              <RecordField className="!min-w-0 [overflow-wrap:anywhere]"
                label="Landlord contact"
                hint={
                  landlordMatch
                    ? `Matched “${landlordMatch.name}” in the directory — confirm or create new.`
                    : "No unique match. Create new, or pick someone already on file."
                }
              >
                <select
                  name="landlordContactId"
                  className={inputClass}
                  defaultValue={landlordMatch?.id ?? CREATE_NEW_CONTACT}
                >
                  <option value={CREATE_NEW_CONTACT}>Create new</option>
                  {owners.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.emiratesId ? ` · ${c.emiratesId}` : ""}
                    </option>
                  ))}
                </select>
              </RecordField>
              <div className="mt-4 grid gap-4">
                <ProposedField name="ll_name" label="Owner name" field={fields.landlordName} placeholder="Al Noor Properties LLC" />
                <ProposedField name="ll_emiratesId" label="Emirates ID" field={fields.landlordEmiratesId} placeholder="784-…" />
                <ProposedField name="ll_email" label="Email" field={fields.landlordEmail} type="email" />
                <ProposedField name="ll_phone" label="Phone" field={fields.landlordPhone} />
                <ProposedField name="ll_company" label="Company" field={fields.landlordCompany} />
                <ProposedField name="ll_licenseNo" label="License no" field={fields.landlordLicenseNo} />
              </div>
            </div>
            <div className="min-w-0">
              <h3 className="mb-3 text-sm font-semibold text-ink">Tenant</h3>
              <RecordField className="!min-w-0 [overflow-wrap:anywhere]"
                label="Tenant contact"
                hint={
                  tenantMatch
                    ? `Matched “${tenantMatch.name}” in the directory — confirm or create new.`
                    : "No unique match. Create new, or pick someone already on file."
                }
              >
                <select
                  name="tenantContactId"
                  className={inputClass}
                  defaultValue={tenantMatch?.id ?? CREATE_NEW_CONTACT}
                >
                  <option value={CREATE_NEW_CONTACT}>Create new</option>
                  {tenants.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.emiratesId ? ` · ${c.emiratesId}` : ""}
                    </option>
                  ))}
                </select>
              </RecordField>
              <div className="mt-4 grid gap-4">
                <ProposedField name="tn_name" label="Tenant name" field={fields.tenantName} placeholder="Ricardo Fernandes" />
                <ProposedField name="tn_emiratesId" label="Emirates ID" field={fields.tenantEmiratesId} placeholder="784-…" />
                <ProposedField name="tn_email" label="Email" field={fields.tenantEmail} type="email" />
                <ProposedField name="tn_phone" label="Phone" field={fields.tenantPhone} />
                <ProposedField name="tn_nationality" label="Nationality" field={fields.tenantNationality} />
                <ProposedField name="tn_company" label="Company" field={fields.tenantCompany} />
              </div>
            </div>
          </div>
        </Sheet>

        <Sheet label="Property">
          <h2 id="review-1" tabIndex={-1} className="mb-3 scroll-mt-24 font-slab text-[19px] font-semibold">Property</h2>
          <RecordField className="!min-w-0"
            label="Use existing property"
            hint={
              propertyMatch
                ? "This unit is already on record. The tenancy will be added to it unless the dates overlap."
                : "No matching unit. Fill the fields below to create the property."
            }
          >
            <select name="propertyId" className={inputClass} defaultValue={propertyMatch?.id ?? ""}>
              <option value="">Create new</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.community}
                  {p.building ? ` · ${p.building}` : ""}
                  {p.unitNo ? ` · ${p.unitNo}` : ""}
                </option>
              ))}
            </select>
          </RecordField>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <RecordField className="!min-w-0" label="Client">
              <select name="clientPrincipalId" className={inputClass} defaultValue={defaultClientId}>
                <option value="">—</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                  </option>
                ))}
              </select>
            </RecordField>
            <ProposedField name="usage" label="Usage" field={fields.usage} placeholder="Residential" />
            <ProposedField name="community" label="Community / location" field={fields.community} required placeholder="Dubai Marina" />
            <ProposedField name="building" label="Building" field={fields.building} />
            <ProposedField name="unitNo" label="Unit no" field={fields.unitNo} />
            <ProposedField name="propertyType" label="Property type" field={fields.propertyType} />
            <ProposedField name="bedrooms" label="Bedrooms" field={fields.bedrooms} type="number" step="1" />
            <ProposedField name="dewaPremiseNo" label="DEWA premises no" field={fields.dewaPremiseNo} />
          </div>
        </Sheet>

        <Sheet label="Contract">
          <h2 id="review-2" tabIndex={-1} className="mb-3 scroll-mt-24 font-slab text-[19px] font-semibold">Contract</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <ProposedField name="ejariNo" label="Ejari no" field={fields.ejariNo} />
            <ProposedField name="noticePeriodDays" label="Notice period (days)" field={fields.noticePeriodDays} type="number" step="1" />
            <ProposedField name="startDate" label="Start date" field={fields.startDate} type="date" required />
            <ProposedField name="endDate" label="End date" field={fields.endDate} type="date" required />
            <ProposedField name="annualRent" label="Annual rent (AED)" field={fields.annualRent} type="number" required />
            <ProposedField name="depositAmount" label="Security deposit (AED)" field={fields.depositAmount} type="number" />
            <ProposedField name="paymentTermsNote" label="Mode of payment" field={fields.paymentTermsNote} placeholder="Four (4) cheques" />
          </div>
        </Sheet>

        <Sheet label="Payment schedule">
          <h2 id="review-3" tabIndex={-1} className="mb-3 scroll-mt-24 font-slab text-[19px] font-semibold">Payment schedule</h2>
          <SheetNote className="mb-3">Seneschal records payments and never holds funds.</SheetNote>
          {paymentItems.length > 0 ? (
            <>
              <p className="mb-3 text-[13px] text-ink-soft [overflow-wrap:anywhere]">
                <span className={`figure ${confidenceTone(fields.paymentItems.confidence)}`}>
                  {Math.round(fields.paymentItems.confidence * 100)}% confidence
                </span>
                {fields.paymentItems.source && ` · “${fields.paymentItems.source}”`}
              </p>
              {paymentItems.map((item, i) => (
                <fieldset key={i} className="min-w-0 border-t border-rule pb-4 last:pb-0">
                  <legend className="py-3 pr-3 text-sm font-semibold">
                    Payment {item.seq} · {(item.instrument ?? "CHEQUE").replaceAll("_", " ").toLowerCase()}
                  </legend>
                  <input type="hidden" name={`pay_${i}_seq`} value={item.seq} />
                  <input type="hidden" name={`pay_${i}_instrument`} value={item.instrument ?? "CHEQUE"} />
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <RecordField label="Due date" className="!min-w-0">
                      <input name={`pay_${i}_dueDate`} type="date" defaultValue={item.dueDate} className={`figure ${inputClass}`} />
                    </RecordField>
                    <RecordField label="Amount (AED)" className="!min-w-0">
                      <input name={`pay_${i}_amount`} type="number" step="0.01" defaultValue={item.amount} className={`figure ${inputClass}`} />
                    </RecordField>
                    <RecordField label="Cheque number" className="!min-w-0">
                      <input name={`pay_${i}_chequeNo`} defaultValue={item.chequeNo ?? ""} className={inputClass} />
                    </RecordField>
                    <RecordField label="Bank" className="!min-w-0">
                      <input name={`pay_${i}_bank`} defaultValue={item.bank ?? ""} className={inputClass} />
                    </RecordField>
                  </div>
                </fieldset>
              ))}
            </>
          ) : (
            <RecordField className="!min-w-0"
              label="Generate cheques (count)"
              hint="No schedule was found in the document. Leave blank to add cheques later, or split the annual rent evenly across this many cheques."
            >
              <input name="chequeCount" type="number" min="0" max="12" className={inputClass} placeholder="4" />
            </RecordField>
          )}
        </Sheet>
      </ExtractionReviewForm>
    </RecordScope>
  );
}
