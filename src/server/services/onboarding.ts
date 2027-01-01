import { prisma } from "../db";
import { type AuthzContext, AuthzError, require_ } from "../authz";
import { recordAudit } from "../audit";
import { createClient } from "./clients";
import { createContact, getContact } from "./contacts";
import { createProperty, getProperty } from "./properties";
import { createTenancy, lockTenancyWrites } from "./tenancies";
import { evenChequeSchedule, setPaymentSchedule } from "./payments";

// Combined tenancy onboarding (Ejari-shaped). Creates landlord + tenant + asset
// + tenancy from one form, reusing existing records where chosen. Each step goes
// through the existing service so audit/evidence/deadlines/risk all apply; this
// orchestrator adds a single tenancy.onboard audit over the whole action.

export interface PartyInput {
  name: string;
  emiratesId?: string;
  email?: string;
  phone?: string;
  nationality?: string;
  company?: string;
  licenseNo?: string;
  licensingAuthority?: string;
}

export interface OnboardInput {
  // landlord: reuse an existing contact OR create a new one
  landlordContactId?: string;
  newLandlord?: PartyInput;
  // tenant: reuse OR create
  tenantContactId?: string;
  newTenant?: PartyInput;
  // asset: reuse a property OR create one
  propertyId?: string;
  newProperty?: {
    clientPrincipalId?: string;
    newClientName?: string;
    community: string;
    building?: string;
    unitNo?: string;
    propertyType?: string;
    bedrooms?: number;
    usage?: string;
    plotNo?: string;
    makaniNo?: string;
    dewaPremiseNo?: string;
    sizeSqm?: number;
  };
  // contract
  ejariNo?: string;
  startDate: Date;
  endDate: Date;
  annualRent: number;
  depositAmount?: number;
  noticePeriodDays?: number;
  paymentTermsNote?: string;
  /** auto-generate this many evenly-spaced cheques summing to annualRent */
  chequeCount?: number;
}

export interface OnboardResult {
  tenancyId: string;
  propertyId: string;
  landlordContactId: string | null;
  tenantContactId: string | null;
}

export async function onboardingRequiresClient(ctx: AuthzContext) {
  require_(ctx, "tenancies.write");
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { type: true },
  });
  return workspace.type === "FIDUCIARY";
}

export async function onboardTenancy(ctx: AuthzContext, input: OnboardInput): Promise<OnboardResult> {
  // creating a tenancy is the gating capability; the sub-calls additionally
  // enforce contacts.write / properties.write for the new-record paths.
  require_(ctx, "tenancies.write");
  if (input.newProperty?.newClientName !== undefined) {
    require_(ctx, "clients.write");
    if (input.propertyId || input.newProperty.clientPrincipalId || !input.newProperty.newClientName.trim()) {
      throw new AuthzError("Choose an existing client or enter a new client name.", 422);
    }
  }
  if (input.noticePeriodDays !== undefined && (!Number.isInteger(input.noticePeriodDays) || input.noticePeriodDays < 1)) {
    throw new AuthzError("Enter a positive notice period in whole days.", 422);
  }
  if (input.chequeCount !== undefined && (!Number.isInteger(input.chequeCount) || input.chequeCount < 0 || input.chequeCount > 12)) {
    throw new AuthzError("Enter a cheque count between 0 and 12.", 422);
  }
  if (input.chequeCount && input.chequeCount > 0) require_(ctx, "payments.write");
  // Clone the mutable assignment book so a rolled-back assignment never leaks into the caller context.
  ctx = { ...ctx, delegatePropertyIds: [...ctx.delegatePropertyIds] };
  return prisma.$transaction(async (tx) => {
    await lockTenancyWrites(tx, ctx.workspaceId);
    const newContacts = new Set<string>();

    // ── landlord
    let landlordContactId: string | null = null;
    if (input.landlordContactId) {
      await getContact(ctx, input.landlordContactId); // workspace + existence check
      landlordContactId = input.landlordContactId;
    } else if (input.newLandlord?.name) {
      const c = await createContact(ctx, { kind: "OWNER", ...input.newLandlord }, tx);
      newContacts.add(c.id);
      landlordContactId = c.id;
    }

    // ── tenant
    let tenantContactId: string | null = null;
    if (input.tenantContactId) {
      await getContact(ctx, input.tenantContactId);
      tenantContactId = input.tenantContactId;
    } else if (input.newTenant?.name) {
      const c = await createContact(ctx, { kind: "TENANT", ...input.newTenant }, tx);
      newContacts.add(c.id);
      tenantContactId = c.id;
    }

    // ── asset
    let propertyId: string;
    if (input.propertyId) {
      await getProperty(ctx, input.propertyId);
      propertyId = input.propertyId;
    } else if (input.newProperty) {
      const community = input.newProperty.community.trim();
      if (!community) throw new AuthzError("Enter the community for the new property.", 422);
      let clientPrincipalId = input.newProperty.clientPrincipalId;
      const displayName = input.newProperty.newClientName?.trim();
      if (displayName) {
        // The workspace lock serializes concurrent onboarding submissions. Never silently
        // attach a property to an existing client merely because two names match.
        const duplicate = await tx.clientPrincipal.findFirst({
          where: { workspaceId: ctx.workspaceId, archivedAt: null, displayName: { equals: displayName, mode: "insensitive" } },
          select: { id: true },
        });
        if (duplicate) throw new AuthzError("A client with this name already exists. Select the existing client or enter a distinct name.", 409);
        clientPrincipalId = (await createClient(ctx, { displayName }, tx)).id;
      } else if (clientPrincipalId) {
        const client = await tx.clientPrincipal.findFirst({
          where: { id: clientPrincipalId, workspaceId: ctx.workspaceId, archivedAt: null },
          select: { id: true },
        });
        if (!client) throw new AuthzError("Not found", 404);
      }
      const p = await createProperty(ctx, {
        clientPrincipalId: clientPrincipalId ?? null,
        community,
        building: input.newProperty.building,
        unitNo: input.newProperty.unitNo,
        propertyType: input.newProperty.propertyType,
        bedrooms: input.newProperty.bedrooms,
        usage: input.newProperty.usage,
        plotNo: input.newProperty.plotNo,
        makaniNo: input.newProperty.makaniNo,
        dewaPremiseNo: input.newProperty.dewaPremiseNo,
        sizeSqm: input.newProperty.sizeSqm,
      }, tx);
      propertyId = p.id;
    } else {
      throw new AuthzError("Onboarding needs an existing property or new property details", 422);
    }

    // ── tenancy (records audit + deadlines + risk via the existing service)
    const tenancy = await createTenancy(ctx, {
      propertyId,
      landlordContactId: landlordContactId ?? undefined,
      tenantContactId: tenantContactId ?? undefined,
      ejariNo: input.ejariNo,
      startDate: input.startDate,
      endDate: input.endDate,
      annualRent: input.annualRent,
      depositAmount: input.depositAmount,
      noticePeriodDays: input.noticePeriodDays,
      paymentTermsNote: input.paymentTermsNote,
      source: "MANUAL",
    }, tx, newContacts);

    // ── optional cheque schedule: even split, evenly spaced across the term,
    // last cheque absorbs rounding so Σ == annualRent (no CHEQUE_TOTAL_MISMATCH).
    if (input.chequeCount && input.chequeCount > 0) {
      await setPaymentSchedule(
        ctx,
        tenancy.id,
        evenChequeSchedule({
          startDate: input.startDate,
          endDate: input.endDate,
          annualRent: input.annualRent,
          chequeCount: input.chequeCount,
        }),
        tx,
      );
    }

    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "tenancy.onboard",
      objectType: "Tenancy",
      objectId: tenancy.id,
    }, tx);

    return { tenancyId: tenancy.id, propertyId, landlordContactId, tenantContactId };
  });
}
