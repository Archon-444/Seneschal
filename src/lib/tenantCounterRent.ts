// Offer.annualRent is Decimal(12, 2). Validate the entered text before
// converting to a number so the proposal and receipt never silently round.
export const counterRentInput = {
  type: "number", inputMode: "decimal", dir: "ltr", min: "0.01", max: "9999999999.99", step: "0.01", required: true,
} as const;

export function validCounterRent(rent: string): boolean {
  return /^\d{1,10}(\.\d{1,2})?$/.test(rent) && Number(rent) > 0;
}
