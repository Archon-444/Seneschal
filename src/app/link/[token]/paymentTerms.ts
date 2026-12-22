import { chequesLabel, type Pair } from "@/lib/linkCopy";
import { agreedChequeCount } from "@/server/services/renewalTerms";

export type LinkPayment = { cheques: Pair } | { schedule: string; method: string | null };

// Only translate the same plain counts recognized by the renewal contract.
// Keep custom terms verbatim and never pass the full offer to the public form.
export function linkPaymentTerms(terms: { paymentSchedule: string; paymentMethod: string | null }): LinkPayment {
  const count = agreedChequeCount(terms);
  return count === null
    ? { schedule: terms.paymentSchedule, method: terms.paymentMethod }
    : { cheques: chequesLabel(count) };
}
