import { describe, expect, it } from "vitest";
import { csvTextCell } from "@/server/reportCsv";

describe("CSV export text cells", () => {
  it("preserves ordinary labels and quotes delimiters and record breaks", () => {
    expect(csvTextCell("Dubai Marina")).toBe("Dubai Marina");
    expect(csvTextCell('Tower "A", East\rWing')).toBe('"Tower ""A"", East\rWing"');
  });

  it("marks formula-shaped text as a literal without changing field boundaries", () => {
    expect(csvTextCell(" + label")).toBe("' + label");
    expect(csvTextCell("＠ label")).toBe("'＠ label");
    expect(csvTextCell("\tlabel")).toBe("'\tlabel");
  });
});
