import { z } from "zod";
import type { ExtractionFields } from "../services/extraction";

const names = new Set(`landlordName tenantName landlordEmiratesId landlordEmail landlordPhone landlordNationality landlordCompany landlordLicenseNo landlordLicensingAuthority tenantEmiratesId tenantEmail tenantPhone tenantNationality tenantCompany tenantPassportNo community building unitNo propertyType bedrooms ejariNo startDate endDate annualRent depositAmount noticePeriodDays noticePeriodSource paymentItems certificateNo usage issueDate vendorName quoteRef invoiceRef amount currency date`.split(" "));
const scalar = z.union([z.string().max(512), z.number(), z.null()]);
const payment = z.object({
  seq: scalar.optional(), dueDate: scalar.optional(), amount: scalar.optional(),
  instrument: scalar.optional(), chequeNo: scalar.optional(), bank: scalar.optional(),
}).strict();
const field = z.object({
  value: z.union([scalar, z.array(payment).max(60)]),
  confidence: z.number().min(0).max(1),
  source: z.string().max(512).optional(),
}).strict();
const result = z.object({ fields: z.record(z.string(), field) }).strict();

export function validateExternalExtraction(text: string): ExtractionFields {
  if (text.length > 64 * 1024) throw new Error("Extraction output is oversized");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = result.parse(JSON.parse(json));
  for (const [name, entry] of Object.entries(parsed.fields)) {
    if (!names.has(name) || (Array.isArray(entry.value) && name !== "paymentItems")) {
      throw new Error("Extraction contains an unexpected field");
    }
  }
  return parsed.fields;
}

export function isAllowedExternalDocument(mime: string, data: Buffer): boolean {
  if (!data.length || data.length > 10 * 1024 * 1024) return false;
  if (mime === "application/pdf") return data.subarray(0, 5).toString() === "%PDF-";
  if (mime === "image/jpeg") return data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (mime === "image/png") return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/webp") return data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP";
  return false;
}
