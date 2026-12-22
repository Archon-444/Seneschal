import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { listContacts } from "@/server/services/contacts";
import {
  RecordButton, RecordField, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass, recordInputClass,
} from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PortfolioList, portfolioName, portfolioRow } from "../_components/PortfolioList";
import { createContactAction } from "../actions";

const KINDS = ["TENANT", "OWNER", "AGENT", "VENDOR", "CONTRACTOR", "CLIENT", "PARTNER", "BUILDING_MANAGEMENT", "ACCOUNTANT", "LAWYER", "OTHER"];
const kindLabel = (kind: string) => kind[0] + kind.slice(1).toLowerCase().replaceAll("_", " ");
const columns = "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_9rem]";

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const ctx = await requireCtx();
  if (!hasCapability(ctx, "contacts.read")) notFound();
  const canWrite = hasCapability(ctx, "contacts.write");
  const contacts = await listContacts(ctx, { q });

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Contacts"
        summary={
          <>
            <span className="figure">{contacts.length}</span> {contacts.length === 1 ? "contact" : "contacts"} {q ? "matching your search" : "in your directory"}
          </>
        }
        actions={canWrite && contacts.length > 0 && (
          <a href="#add-contact" className={recordButtonClass("secondary", "lg:hidden")}>Add contact</a>
        )}
      />
      <div className={canWrite ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem]" : ""}>
        <div className="min-w-0">
          {(q || contacts.length > 0) && (
            <form key={q} role="search" aria-label="Search contacts" action="/contacts" method="get" className="mb-4 flex flex-wrap items-center gap-2">
              <input
                type="search"
                name="q"
                aria-label="Search contacts"
                defaultValue={q}
                placeholder="Search contacts…"
                className={`${recordInputClass} max-w-md flex-[1_1_15rem] max-sm:!h-11`}
              />
              <RecordButton type="submit" variant="secondary">Search</RecordButton>
              {q && <Link href="/contacts" className={recordButtonClass("quiet", "min-h-11 sm:min-h-9")}>Clear search</Link>}
            </form>
          )}
          {contacts.length ? (
            <PortfolioList
              label="Contacts"
              columns={columns}
              headings={<><span>Contact</span><span>Email &amp; phone</span><span className="hidden xl:block">Emirates ID</span></>}
            >
              {contacts.map((contact) => (
                <li key={contact.id}>
                  <a
                    href={`/contacts/${contact.id}${q ? `?q=${encodeURIComponent(q)}` : ""}`}
                    className={`group ${portfolioRow} ${columns}`}
                  >
                    <span>
                      <span className={portfolioName}>{contact.name}</span>
                      <span className="mt-0.5 block text-[13px] text-ink-soft">
                        {kindLabel(contact.kind)}{contact.company && ` · ${contact.company}`}
                      </span>
                    </span>
                    <span className="text-[13px]">
                      {contact.email && <span className="block"><span className="sr-only">Email </span>{contact.email}</span>}
                      {contact.phone && <span className="figure block"><span className="sr-only">Phone </span>{contact.phone}</span>}
                      {!contact.email && !contact.phone && <span className="text-ink-soft">No email or phone</span>}
                    </span>
                    <span className={`text-[13px] lg:col-span-2 xl:col-span-1 ${contact.emiratesId ? "" : "max-xl:hidden"}`}>
                      <span className="text-ink-soft xl:sr-only">Emirates ID </span>
                      <span className="figure">{contact.emiratesId ?? "—"}</span>
                    </span>
                  </a>
                </li>
              ))}
            </PortfolioList>
          ) : (
            <Sheet>
              <SheetHeading>{q ? "No matching contacts" : canWrite ? "No contacts yet" : "No contacts in your view"}</SheetHeading>
              <SheetNote className="[overflow-wrap:anywhere]">
                {q ? `No contacts match “${q}”. Try part of a name, company, email, phone or Emirates ID.`
                  : canWrite ? "Add a tenant or owner to link them to a tenancy, or a vendor to assign a proof request."
                  : "If you expected to see a contact, ask your workspace administrator to check your access."}
              </SheetNote>
            </Sheet>
          )}
        </div>
        {canWrite && (
          <div id="add-contact" tabIndex={-1} className="min-w-0 scroll-mt-4">
            <Sheet label="Add contact">
              <SheetHeading>Add contact</SheetHeading>
              <form action={createContactAction} className="space-y-4">
                <RecordField label="Name" required>
                  <input name="name" required className={recordInputClass} />
                </RecordField>
                <RecordField label="Kind">
                  <select name="kind" className={recordInputClass}>
                    {KINDS.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                  </select>
                </RecordField>
                <RecordField label="Email">
                  <input name="email" type="email" className={recordInputClass} />
                </RecordField>
                <RecordField label="Phone">
                  <input name="phone" type="tel" className={`figure ${recordInputClass}`} />
                </RecordField>
                <RecordField label="Company">
                  <input name="company" className={recordInputClass} />
                </RecordField>
                <RecordSubmitButton pendingLabel="Adding…">Add contact</RecordSubmitButton>
              </form>
            </Sheet>
          </div>
        )}
      </div>
    </RecordScope>
  );
}
