import type { ExtractionFields } from "../services/extraction";

export const EJARI_MODEL = "ejari-ocr-v1";

export type ScanLine = { text: string; confidence: number };

function date(value: string) {
  const parts = value.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/);
  if (!parts) return;
  const [, a, m, b] = parts;
  const [year, day] = a.length === 4 ? [a, b] : [b, a];
  const iso = `${year}-${m.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const parsed = new Date(iso);
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? iso : undefined;
}

// Recognize labelled English fields in a bilingual certificate. Never infer an
// annual rent from the total contract value, or a term from the issue date.
export function ejariFields(lines: ScanLine[]): ExtractionFields {
  const fields: ExtractionFields = {};
  if (!lines.some(({ text }) => /\bEJARI\b|tenancy contract registration certificate/i.test(text))) return fields;
  const conflicts = new Set<string>();
  for (const { text, confidence } of lines) {
    const source = text.replace(/\s+/g, " ").trim().slice(0, 512);
    const put = (name: string, value?: string | number) => {
      if (value === undefined || value === "" || conflicts.has(name)) return;
      if (fields[name] && fields[name].value !== value) {
        delete fields[name];
        conflicts.add(name);
        return;
      }
      fields[name] = { value, source, confidence: Math.max(0, Math.min(1, confidence / 100)) };
    };
    const id = source.match(/\b(Ejari(?: Registration)?|Registration|Contract|Certificate)\s*(?:No\.?|Number|#)\s*[:#-]?\s*(\d[\d/-]{4,}\d)\b/i);
    if (id) put(/^certificate$/i.test(id[1]) ? "certificateNo" : "ejariNo", id[2]);
    // ID and passport expiry dates also occur on tenancy certificates.
    const dates = source.matchAll(/\b(?:contract\s+|tenancy\s+|lease\s+)?(start|end|expiry|commencement|issue)(?:\s+date)?\s*[:.-]?\s*([\d./-]+)/gi);
    for (const [, label, raw] of dates) {
      if (/^expiry$/i.test(label) && /passport|emirates id|licen[cs]e|visa/i.test(source)) continue;
      const key = /^issue$/i.test(label) ? "issueDate" : /^(end|expiry)$/i.test(label) ? "endDate" : "startDate";
      put(key, date(raw));
    }
    const amounts = source.matchAll(/\b(annual (?:rent(?:al)?(?: amount| value)?|amount)|security deposit|deposit amount)\s*(?:\(AED\))?\s*:?\s*(?:AED\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\w,.])/gi);
    for (const [, label, raw] of amounts) {
      const amount = Number(raw.replaceAll(",", ""));
      if (amount < 1e10) put(/^annual/i.test(label) ? "annualRent" : "depositAmount", amount);
    }
    const property = source.match(/^Property\s*:\s*([^,]+),\s*Unit\s+([\w/-]+),\s*(.+)$/i);
    if (property) {
      put("building", property[1].trim());
      put("unitNo", property[2]);
      put("community", property[3].trim());
    }
    const labels: [string, RegExp][] = [
      ["landlordName", /^(?:landlord|lessor|owner)(?:'s)?(?: name)?\s*:\s*(.+)|^(?:landlord|lessor|owner) name\s+(.+)/i],
      ["tenantName", /^(?:tenant|lessee)(?:'s)?(?: name)?\s*:\s*(.+)|^(?:tenant|lessee) name\s+(.+)/i],
      ["building", /^building(?: name)?\s*:\s*(.+)|^building name\s+(.+)/i],
      ["community", /^(?:community|location|area name|property location)\s*:?\s+(.+)/i],
    ];
    for (const [key, re] of labels) {
      const match = source.match(re);
      if (!match) continue;
      const value = (match[1] || match[2]).split(/\s+(?:Emirates ID|Passport|Mobile|Email|Unit No|Plot No|Nationality)\b/i)[0].trim();
      if (value.length > 1 && /[a-z]/i.test(value) && !/@/.test(value)) put(key, value);
    }
    put("unitNo", source.match(/\b(?:unit|property)\s*(?:No\.?|Number|#)\s*[:.-]?\s*([\w/-]*\d[\w/-]*)\b/i)?.[1]);
    put("dewaPremiseNo", source.match(/\b(?:DEWA\s+)?premise[s]?\s*(?:No\.?|Number)\s*:?\s*(\d{5,})\b/i)?.[1]);
    put("propertyType", source.match(/\b(?:property|unit) type\s*:?\s*(Apartment|Flat|Villa|Townhouse|Office|Shop|Studio|Warehouse|Land)\b/i)?.[1]);
    put("usage", source.match(/\b(?:usage|property use)\s*:?\s*(Residential|Commercial|Industrial)\b/i)?.[1]);
  }
  if (conflicts.has("ejariNo")) delete fields.certificateNo;
  return fields;
}

// Some Ejari readers call the registration reference certificateNo. Keep
// its original source and never promote a generic certificate into a lease.
export function withEjariReference(fields: ExtractionFields): ExtractionFields {
  if (fields.ejariNo?.value || !fields.startDate?.value || !fields.endDate?.value || !fields.certificateNo?.value) return fields;
  return { ...fields, ejariNo: fields.certificateNo };
}
