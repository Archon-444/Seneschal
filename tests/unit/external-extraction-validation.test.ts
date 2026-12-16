import { describe, expect, it } from "vitest";
import { isAllowedExternalDocument, validateExternalExtraction } from "@/server/extraction/validate";

describe("external extraction validation", () => {
  it("allows the defined fields and their typed confidence", () => {
    expect(validateExternalExtraction(JSON.stringify({
      fields: { community: { value: "Example Community", confidence: 0.82 } },
    }))).toEqual({ community: { value: "Example Community", confidence: 0.82 } });
  });

  it("rejects unexpected fields and invalid confidence", () => {
    expect(() => validateExternalExtraction('{"fields":{"newField":{"value":"abc","confidence":0.7}}}')).toThrow();
    expect(() => validateExternalExtraction('{"fields":{"community":{"value":"abc","confidence":1.7}}}')).toThrow();
  });

  it("uses file bytes as well as MIME and rejects unsupported formats", () => {
    expect(isAllowedExternalDocument("application/pdf", Buffer.from("%PDF-1.7"))).toBe(true);
    expect(isAllowedExternalDocument("application/pdf", Buffer.from("non-PDF"))).toBe(false);
    expect(isAllowedExternalDocument("text/plain", Buffer.from("example"))).toBe(false);
  });
});
