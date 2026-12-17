import { Prisma } from "@prisma/client";
import { prisma } from "../db";

// A Contact is shared: the same person is a tenancy party on one record, a
// proof assignee on another, and a membership subject on a third. Import
// rollback archives the contacts a batch created, and that is only safe when
// nothing outside the batch still points at them (review finding MEDIUM-7).
//
// The referrer set is derived from the Prisma schema rather than hand-listed,
// so a future `Foo.witnessContactId` is covered the day it is added instead of
// silently slipping past this guard. `contactReferrers` is asserted against the
// schema in tests/unit/contactReferences.test.ts.

type Db = Prisma.TransactionClient;

export interface ContactReferrer {
  /** Model name as written in schema.prisma, used in the human-readable reason. */
  model: string;
  /** Prisma client delegate for that model. */
  delegate: string;
  /** Scalar fields on the model that hold a Contact id. */
  fields: string[];
  /** Archived rows are not live references, so models carrying archivedAt filter on it. */
  hasArchivedAt: boolean;
}

let cached: ContactReferrer[] | null = null;

/** Every model/field pair in the schema that stores a Contact id. */
export function contactReferrers(): ContactReferrer[] {
  if (cached) return cached;
  const out: ContactReferrer[] = [];
  for (const model of Prisma.dmmf.datamodel.models) {
    const fields = model.fields
      .filter((f) => f.kind === "scalar" && /ContactId$/.test(f.name))
      .map((f) => f.name);
    if (!fields.length) continue;
    out.push({
      model: model.name,
      delegate: model.name.charAt(0).toLowerCase() + model.name.slice(1),
      fields,
      hasArchivedAt: model.fields.some((f) => f.name === "archivedAt"),
    });
  }
  cached = out;
  return out;
}

type ReferenceDelegate = {
  findMany(args: {
    where: Record<string, unknown>;
    select: Record<string, boolean>;
  }): Promise<Record<string, string | null>[]>;
};

/**
 * Read one set per model, even for large batches. Preview can omit the
 * properties and tenancies about to be archived. Confirmation runs the same
 * check without omissions after archiving those records.
 */
export async function findContactReferences(
  workspaceId: string,
  contactIds: string[],
  db: Db = prisma,
  omit?: { propertyIds: string[]; tenancyIds: string[] },
): Promise<Map<string, string[]>> {
  const found = new Map(contactIds.map((id) => [id, [] as string[]]));
  if (!contactIds.length) return found;
  for (const ref of contactReferrers()) {
    const delegate = (db as unknown as Record<string, ReferenceDelegate | undefined>)[ref.delegate];
    if (!delegate?.findMany) {
      throw new Error(`No Prisma delegate "${ref.delegate}" for contact reference check`);
    }
    const where: Record<string, unknown> = {
      workspaceId,
      OR: ref.fields.map((f) => ({ [f]: { in: contactIds } })),
    };
    if (ref.hasArchivedAt) where.archivedAt = null;
    if (omit && ref.model === "Property") where.id = { notIn: omit.propertyIds };
    if (omit && ref.model === "Tenancy") where.id = { notIn: omit.tenancyIds };
    const select = Object.fromEntries(ref.fields.map((field) => [field, true]));
    for (const row of await delegate.findMany({ where, select })) {
      for (const id of Object.values(row)) {
        const models = id && found.get(id);
        if (models && !models.includes(ref.model)) models.push(ref.model);
      }
    }
  }
  return found;
}
