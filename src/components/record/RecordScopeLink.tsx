import Link from "next/link";
import { type AuthzContext, hasCapability } from "@/server/authz";
import { resolveScopeLink } from "@/components/ui";

const targets = {
  TENANCY: "renewals.read",
  PROPERTY: "properties.read",
  CLIENT: "clients.read",
  PROOF_REQUEST: "proofs.read",
  PAYMENT_ITEM: "payments.read",
} as const;

export function RecordScopeLink({ ctx, scopeType, scopeId }: {
  ctx: AuthzContext;
  scopeType: string;
  scopeId: string | null;
}) {
  const capability = targets[scopeType as keyof typeof targets];
  const href = resolveScopeLink(scopeType, scopeId);
  const label = scopeType[0] + scopeType.slice(1).toLowerCase().replaceAll("_", " ");
  return href && capability && hasCapability(ctx, capability) ? (
    <Link className="inline-flex min-h-11 items-center font-medium text-ink underline decoration-sheet-line underline-offset-4 hover:decoration-ink" href={href}>
      {label}
    </Link>
  ) : <span>{label}</span>;
}
