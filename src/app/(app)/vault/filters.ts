import type { DocumentKind } from "@prisma/client";
import { parseDocumentKind } from "@/server/services/documents";

export type VaultFilters = { kind?: string; archived?: string };

export function vaultFilters(params: VaultFilters) {
  return {
    kind: parseDocumentKind(params.kind),
    includeArchived: params.archived === "1",
  };
}

export function vaultPath(includeArchived: boolean, kind?: DocumentKind, id?: string) {
  const query = new URLSearchParams();
  if (includeArchived) query.set("archived", "1");
  if (kind) query.set("kind", kind);
  const base = id ? `/vault/${id}` : "/vault";
  return query.size ? `${base}?${query}` : base;
}
