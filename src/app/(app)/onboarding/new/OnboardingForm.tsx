"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type InputHTMLAttributes } from "react";
import { RecordButton, RecordField, recordInputClass, Sheet, SheetNote } from "@/components/record/kit";
import { formatAed } from "@/lib/money";
import { formatDubaiDate, noticeGate } from "@/server/calculators/dates";
import { onboardTenancyAction } from "../../actions";

type Option = { id: string; label: string };
type Options = {
  workspaceId: string;
  requiresClient: boolean;
  properties: (Option & { clientId: string | null; lastEndDate: string | null })[];
  clients: Option[];
  landlords: Option[];
  tenants: Option[];
};

type SetupError = { message: string; field?: "endDate" | "noticePeriodDays" };

const steps = ["Property", "People", "Contract", "Review"];
const titles = ["Property and client", "Landlord and tenant", "Dates and rent", "Review tenancy"];
const inputClass = recordInputClass + " max-sm:h-11";
const grid = "grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2";
const disclosure = "cursor-pointer py-3 text-sm font-medium text-ink";
const subscribeToHydration = () => () => {};

function Entry({ label, party, error, ...input }: InputHTMLAttributes<HTMLInputElement> & {
  label: string; party?: string; error?: SetupError | null;
}) {
  const invalid = !!error && input.name === error.field;
  return (
    <div className="min-w-0">
      <RecordField label={label} required={input.required}>
        <input {...input} aria-label={party ? party + " " + label : undefined}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? "contract-error" : input["aria-describedby"]}
          className={inputClass} />
      </RecordField>
      {invalid && <p id="contract-error" role="alert" className="mt-1 text-sm text-gap">{error.message}</p>}
    </div>
  );
}

function Choices({ options }: { options: Option[] }) {
  return options.map(({ id, label }) => <option key={id} value={id}>{label}</option>);
}

// Keep draft values mounted when the selection changes. Disabled fieldsets
// exclude the unused branch from both browser validation and FormData.
function PropertyFields({ properties, clients, requiresClient }: Options) {
  const [propertyId, setProperty] = useState(properties.length ? "" : "new");
  const [clientId, setClient] = useState(requiresClient && !clients.length ? "new" : "");
  const property = properties.find((p) => p.id === propertyId);
  return (
    <>
      <RecordField label="Property" required>
        <select className={inputClass} name={propertyId === "new" ? undefined : "propertyId"}
          value={propertyId} onChange={(event) => setProperty(event.target.value)} required>
          {properties.length > 0 && <option value="">Choose a property</option>}
          <option value="new">Add a new property</option>
          <Choices options={properties} />
        </select>
      </RecordField>
      {property && (
        <div className="mt-4 space-y-1 border-l-2 border-gold-500 pl-3 text-sm [overflow-wrap:anywhere]">
          <p>{clients.find((c) => c.id === property.clientId)?.label ?? "No active client"}</p>
          <SheetNote>{property.lastEndDate ? <>Latest tenancy end date · <span className="figure">{property.lastEndDate}</span></> : "No tenancy on file"}</SheetNote>
        </div>
      )}
      <fieldset hidden={propertyId !== "new"} disabled={propertyId !== "new"} className="mt-4 min-w-0">
        <legend className="sr-only">New property</legend>
        <div className={grid}>
          <RecordField label="Client" required={requiresClient}>
            <select className={inputClass} name={clientId === "new" ? undefined : "pr_clientPrincipalId"}
              value={clientId} onChange={(event) => setClient(event.target.value)} required={requiresClient}>
              <option value="">{requiresClient ? "Choose a client" : "No client"}</option>
              <option value="new">Add a new client</option>
              <Choices options={clients} />
            </select>
          </RecordField>
          <fieldset hidden={clientId !== "new"} disabled={clientId !== "new"} className="min-w-0">
            <Entry label="New client name" name="newClientName" required pattern=".*\S.*" />
          </fieldset>
          <Entry label="Community or location" name="pr_community" required pattern=".*\S.*" />
          <Entry label="Building" name="pr_building" />
          <Entry label="Unit number" name="pr_unitNo" />
        </div>
        <details className="mt-4 border-t border-rule">
          <summary className={disclosure}>Property details and reference numbers</summary>
          <div className={grid}>
            <RecordField label="Usage">
              <select name="pr_usage" className={inputClass}>
                <option value="">Choose usage</option>
                <option>Residential</option>
                <option>Commercial</option>
                <option>Industrial</option>
              </select>
            </RecordField>
            <Entry label="Property type" name="pr_propertyType" />
            <Entry label="Bedrooms" name="pr_bedrooms" type="number" min="0" />
            <Entry label="Area (m²)" name="pr_sizeSqm" type="number" min="0" step="0.01" max="99999999.99" />
            <Entry label="Plot number" name="pr_plotNo" />
            <Entry label="Makani number" name="pr_makaniNo" />
            <Entry label="DEWA premises number" name="pr_dewaPremiseNo" />
          </div>
        </details>
      </fieldset>
    </>
  );
}

function PartyFields({ party, options }: { party: "Landlord" | "Tenant"; options: Option[] }) {
  const [selected, setSelected] = useState("");
  const prefix = party === "Landlord" ? "ll_" : "tn_";
  const role = party.toLowerCase();
  return (
    <div className="mt-4">
      <RecordField label={party}>
        <select name={selected === "new" ? undefined : role + "ContactId"} className={inputClass}
          value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Add later</option>
          <option value="new">Add a new {role}</option>
          <Choices options={options} />
        </select>
      </RecordField>
      <fieldset hidden={selected !== "new"} disabled={selected !== "new"} className="mt-4 min-w-0">
        <legend className="sr-only">New {role}</legend>
        <div className={grid}>
          <Entry label={party + " name"} name={prefix + "name"} required pattern=".*\S.*" />
          <Entry label="Emirates ID" party={party} name={prefix + "emiratesId"} />
          <Entry label="Email" party={party} name={prefix + "email"} type="email" />
          <Entry label="Phone" party={party} name={prefix + "phone"} type="tel" />
        </div>
        <details className="mt-2">
          <summary className={disclosure}>{party} nationality and company details</summary>
          <div className={grid}>
            <Entry label="Nationality" party={party} name={prefix + "nationality"} />
            <Entry label="Company" party={party} name={prefix + "company"} />
            <Entry label="Licence number" party={party} name={prefix + "licenseNo"} />
            <Entry label="Licensing authority" party={party} name={prefix + "licensingAuthority"} />
          </div>
        </details>
      </fieldset>
    </div>
  );
}

function ContractFields({ error }: { error: SetupError | null }) {
  return (
    <>
      <div className={grid}>
        <Entry label="Start date" name="startDate" type="date" required max="9999-12-31" />
        <Entry label="End date" name="endDate" error={error} type="date" required max="9999-12-31" />
        <Entry label="Annual rent (AED)" name="annualRent" type="number" min="0.01" max="9999999999.99" step="0.01" required />
        <Entry label="Notice period (days)" name="noticePeriodDays" error={error} type="number" min="1" defaultValue="90" required />
        <Entry label="Ejari number" name="ejariNo" />
        <Entry label="Security deposit (AED)" name="depositAmount" type="number" min="0" max="9999999999.99" step="0.01" />
        <div className="min-w-0">
          <Entry label="Payment terms" name="paymentTermsNote" aria-describedby="payment-guidance" />
          <p id="payment-guidance" className="mt-1 text-[13px] text-ink-soft">Payment terms are notes only. Use Number of cheques to create a schedule.</p>
        </div>
        <div className="min-w-0">
          <Entry label="Number of cheques" name="chequeCount" aria-describedby="cheque-guidance" type="number" min="0" max="12" />
          <p id="cheque-guidance" className="mt-1 text-[13px] text-ink-soft">Enter up to 12 cheques to split the annual rent evenly across the term. Leave blank for no schedule.</p>
        </div>
      </div>
    </>
  );
}

function Review({ data, options }: { data: FormData; options: Options }) {
  const value = (key: string) => String(data.get(key) ?? "").trim();
  const property = options.properties.find((p) => p.id === value("propertyId"));
  const client = options.clients.find((c) => c.id === (property?.clientId ?? value("pr_clientPrincipalId")));
  const start = new Date(value("startDate"));
  const end = new Date(value("endDate"));
  const days = Number(value("noticePeriodDays"));
  const count = Number(value("chequeCount"));
  const paymentNote = value("paymentTermsNote");
  const scheduleHint = paymentNote && !count
    ? "Payment terms are notes only. To create a schedule, select Back and fill in Number of cheques."
    : "";
  const rows = [
    ["Property", property?.label ?? [value("pr_community"), value("pr_building"), value("pr_unitNo"), "New property"].filter(Boolean).join(" · ")],
    ["Client", client?.label ?? (value("newClientName") ? value("newClientName") + " · New client" : "No active client")],
    ["Landlord", options.landlords.find((l) => l.id === value("landlordContactId"))?.label ?? (value("ll_name") ? value("ll_name") + " · New contact" : "Add later")],
    ["Tenant", options.tenants.find((t) => t.id === value("tenantContactId"))?.label ?? (value("tn_name") ? value("tn_name") + " · New contact" : "Add later")],
    ["Contract dates", formatDubaiDate(start) + " – " + formatDubaiDate(end), "figure"],
    ["Notice deadline", formatDubaiDate(noticeGate(end, days).date) + " · " + days + " days", "figure"],
    ["Annual rent", formatAed(value("annualRent")), "figure"],
    ["Security deposit", value("depositAmount") && formatAed(value("depositAmount")), "figure"],
    ["Cheques", count ? count + " across the term" : "No schedule", "", scheduleHint],
    ["Payment terms", paymentNote],
    ["Ejari number", value("ejariNo")],
  ];
  return (
    <>
      <dl className="divide-y divide-rule text-sm">
        {rows.map(([label, detail, style, hint]) => detail && (
          <div key={label} className="grid gap-1 py-2.5 sm:grid-cols-[10rem_1fr]">
            <dt className="text-ink-soft">{label}</dt>
            <dd className={"min-w-0 font-medium [overflow-wrap:anywhere] " + (style ?? "")}>
              <span>{detail}</span>
              {hint && <SheetNote className="mt-1 font-normal">{hint}</SheetNote>}
            </dd>
          </div>
        ))}
      </dl>
      <SheetNote className="mt-3">Choose a previous step above to make changes. Saving creates the tenancy and all new records together.</SheetNote>
    </>
  );
}

export function OnboardingForm(options: Options) {
  const [step, setStep] = useState(0);
  const [review, setReview] = useState<FormData>();
  const [error, setError] = useState<SetupError | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const saveErrorRef = useRef<HTMLParagraphElement>(null);
  const [saving, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const pending = saving || saved;
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current !== step) heading.current?.focus();
    previous.current = step;
  }, [step]);

  // Wait for the controls to re-enable after a failed save before moving focus.
  useEffect(() => {
    if (!error || pending) return;
    if (error.field) formRef.current?.querySelector<HTMLInputElement>(`[name="${error.field}"]`)?.focus();
    else saveErrorRef.current?.focus();
  }, [error, pending]);

  function goTo(next: number) {
    setError(null);
    setStep(next);
  }

  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !ready) return;
    if (step === 3 && review) {
      setError(null);
      startTransition(async () => {
        try {
          const result = await onboardTenancyAction(review);
          if (result.path !== undefined) {
            setSaved(true);
            window.location.replace(result.path);
            return;
          }
          setError({ message: result.error });
        } catch (err) {
          unstable_rethrow(err);
          setError({ message: "Couldn’t confirm the save. Check the property file before trying again." });
        }
      });
      return;
    }
    const form = event.currentTarget;
    const invalid = form.querySelector<HTMLInputElement>("fieldset[data-step]:not([hidden]) :is(input,select):invalid");
    if (invalid) {
      const details = invalid.closest("details");
      if (details) details.open = true;
      invalid.reportValidity();
      return;
    }
    if (step === 2) {
      const data = new FormData(form);
      const end = new Date(String(data.get("endDate")));
      if (!(end > new Date(String(data.get("startDate"))))) {
        setError({ field: "endDate", message: "Enter an end date after the start date." });
        return;
      }
      const days = Number(data.get("noticePeriodDays"));
      if (!Number.isInteger(days) || days <= 0 || !Number.isFinite(noticeGate(end, days).date.getTime())) {
        setError({ field: "noticePeriodDays", message: "Enter a valid notice period in whole days." });
        return;
      }
      setReview(data);
    }
    goTo(step + 1);
  }

  return (
    <Sheet label="Tenancy setup">
      <form ref={formRef} method="post" noValidate onSubmit={advance} onChange={(event) => {
        if (!error) return;
        const name = event.target.getAttribute("name");
        if (!error.field || name === error.field || name === "endDate" || (name === "startDate" && error.field === "endDate")) {
          setError(null);
        }
      }}>
        <input type="hidden" name="workspaceId" value={options.workspaceId} />
        <fieldset disabled={!ready || pending} className="min-w-0">
          <legend className="sr-only">Tenancy details</legend>
          <ol aria-label="Setup progress" className="mb-5 grid grid-cols-4 border-b border-rule text-center text-xs sm:text-sm">
            {steps.map((label, index) => (
              <li key={label} aria-current={step === index ? "step" : undefined}
                className={index === step ? "border-b-[3px] border-gold-500 font-semibold" : "text-ink-soft"}>
                {index < step ? (
                  <button type="button" className="min-h-11 w-full text-ink underline underline-offset-4" onClick={() => goTo(index)}>
                    <span className="sr-only">Edit </span>{label}
                  </button>
                ) : <span className="inline-flex min-h-11 items-center">{label}</span>}
              </li>
            ))}
          </ol>
          <h2 ref={heading} tabIndex={-1} className="mb-4 scroll-mt-24 font-slab text-xl font-semibold">
            <span className="sr-only">Step {step + 1} of 4. </span>{titles[step]}
          </h2>
          <fieldset data-step hidden={step !== 0} className="min-w-0">
            <PropertyFields {...options} />
          </fieldset>
          <fieldset data-step hidden={step !== 1} className="min-w-0">
            <SheetNote>Reuse contacts on file, add new ones or leave either for later.</SheetNote>
            <PartyFields party="Landlord" options={options.landlords} />
            <PartyFields party="Tenant" options={options.tenants} />
          </fieldset>
          <fieldset data-step hidden={step !== 2} className="min-w-0">
            <ContractFields error={error} />
          </fieldset>
          {step === 3 && review && <Review data={review} options={options} />}
          {error && !error.field && (
            <p ref={saveErrorRef} role="alert" tabIndex={-1} className="mt-4 scroll-mt-24 text-sm font-medium text-gap [overflow-wrap:anywhere]">
              {error.message}
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-rule pt-4">
            {step > 0 && <RecordButton variant="secondary" className="mr-auto" onClick={() => goTo(step - 1)}>Back</RecordButton>}
            <RecordButton type="submit">
              {pending ? "Creating…" : step === 3 ? "Create tenancy" : step === 2 ? "Review tenancy" : "Continue"}
            </RecordButton>
          </div>
        </fieldset>
        <p role="status" className="sr-only">{saved ? "Tenancy created. Opening the property file." : saving ? "Creating tenancy…" : ""}</p>
      </form>
    </Sheet>
  );
}
