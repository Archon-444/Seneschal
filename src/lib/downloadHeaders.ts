/** Treat uploaded names and media types as untrusted metadata. */
export function attachmentHeaders(name: string, mime: string) {
  const normalized = Buffer.from(name, "utf8").toString("utf8")
    .replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 200);
  const filename = normalized.replace(/[^a-z0-9._ -]/gi, "_").trim() || "download";
  // Normalize again after slicing so a cut surrogate won't break URI encoding.
  const encoded = encodeURIComponent(Buffer.from(normalized || "download", "utf8").toString("utf8"))
    .replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return {
    "Content-Type": /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mime)
      ? mime : "application/octet-stream",
    "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
}
