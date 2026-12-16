import { prisma } from "../db";
import { type AuthzContext, AuthzError, require_ } from "../authz";
import { recordAudit } from "../audit";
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

export async function onboardTenancy(ctx: AuthzContext, input: OnboardInput): Promise<OnboardResult> {
  // creating a tenancy is the gating capability; the sub-calls additionally
  // enforce contacts.write / properties.write for the new-record paths.
  require_(ctx, "tenancies.write");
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
      const p = await createProperty(ctx, {
        clientPrincipalId: input.newProperty.clientPrincipalId ?? null,
        community: input.newProperty.community,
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
