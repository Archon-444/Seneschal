import { expect, it } from "vitest";
import { attachmentHeaders } from "@/lib/downloadHeaders";

it("sets no-store and preserves an international attachment name safely", () => {
  const headers = attachmentHeaders("Contrat signé.pdf", "application/pdf");
  expect(headers["Content-Disposition"]).toContain("Contrat%20sign%C3%A9.pdf");
  expect(headers["Cache-Control"]).toBe("private, no-store");
  expect(headers["Content-Type"]).toBe("application/pdf");
});

it("falls back for malformed metadata", () => {
  const headers = new Headers(attachmentHeaders("Folder/Scan\rCopy", "not a media type"));
  expect(headers.get("content-type")).toBe("application/octet-stream");
  expect(headers.get("content-disposition")).toContain('filename="Folder_Scan_Copy"');
});
