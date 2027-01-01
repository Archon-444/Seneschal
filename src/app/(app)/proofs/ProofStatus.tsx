import type { ProofStatus as State } from "@prisma/client";
import { Chip, type ChipTone } from "@/components/record/kit";

const states: Record<State, [ChipTone, string]> = {
  OPEN: ["neutral", "Open"],
  SENT: ["pending", "Sent"],
  WAITING_PROOF: ["pending", "Awaiting proof"],
  SUBMITTED: ["pending", "Submitted"],
  APPROVED: ["onfile", "Approved"],
  REJECTED: ["gap", "Rejected"],
  OVERDUE: ["gap", "Overdue"],
  CLOSED: ["neutral", "Closed"],
};

export function ProofStatus({ status }: { status: State }) {
  const [tone, label] = states[status];
  return <Chip tone={tone}>{label}</Chip>;
}
