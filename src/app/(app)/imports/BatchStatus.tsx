import type { ImportStatus } from "@prisma/client";
import { Chip } from "@/components/record/kit";

export function BatchStatus({ status }: { status: ImportStatus }) {
  if (status === "COMMITTED") return <Chip tone="onfile">Committed</Chip>;
  if (status === "ROLLED_BACK") return <Chip>Rolled back</Chip>;
  return <Chip tone="pending">Awaiting review</Chip>;
}

export function rowCount(count: number) {
  return <><span className="figure">{count}</span> {count === 1 ? "row" : "rows"}</>;
}
