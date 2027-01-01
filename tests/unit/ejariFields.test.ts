import { expect, it } from "vitest";
import { ejariFields, withEjariReference } from "@/server/extraction/ejariFields";

function read(...texts: string[]) {
  return withEjariReference(ejariFields(texts.map(text => ({ text, confidence: 86 }))));
}

it("uses contract labels and keeps OCR excerpts even with multiple amounts on a line", () => {
  const fields = read("Tenancy Contract Registration Certificate", "Contract No. 0234556691", "Certificate No: 2026/135790",
    "Start Date 14-02-2026 End Date 13-02-2027", "Annual Amount (AED) 93,500.75 Contract Value: AED 187,001.50",
    "Security Deposit 4,675", "Owner Name Sample Owner", "Tenant Name Sample Tenant", "Building Name Example Tower",
    "Unit No. A-201", "Property type: Apartment", "Passport Expiry Date: 30/01/2032", "DEWA Premises No: 123456789", "Location Dubai Marina");
  expect(fields.ejariNo).toEqual({ value: "0234556691", confidence: 0.86, source: "Contract No. 0234556691" });
  expect(Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.value]))).toMatchObject({
    startDate: "2026-02-14", endDate: "2027-02-13", annualRent: 93500.75, depositAmount: 4675,
    landlordName: "Sample Owner", tenantName: "Sample Tenant", building: "Example Tower", unitNo: "A-201", propertyType: "Apartment",
    dewaPremiseNo: "123456789", community: "Dubai Marina",
  });
});

it("only suggests a certificate reference with a lease term", () => {
  const source = "Certificate No: 2026/121212";
  expect(read("EJARI", source).ejariNo).toBeUndefined();
  expect(read("EJARI", source, "Contract Start: 2026-01-01 Contract End: 2026-12-31").ejariNo)
    .toEqual({ value: "2026/121212", source, confidence: 0.86 });
  expect(read("Utility receipt", source, "Start Date 01/01/2026 End Date 31/12/2026")).toEqual({});
});

it("leaves invalid or ambiguous values blank", () => {
  const fields = read("EJARI", "Issue Date: 13/01/2026", "Contract Start: 31/02/2026", "Contract Value: 50000",
    "Annual Rent: 1,2,34", "Tenant: Person One", "Tenant: Person Two", "Expiry date: 01/01/2027");
  expect(fields.issueDate.value).toBe("2026-01-13");
  expect(fields.startDate).toBeUndefined();
  expect(fields.tenantName).toBeUndefined();
  expect(fields.annualRent).toBeUndefined();
});
