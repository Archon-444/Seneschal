/** Use a plain anchor so navigation prefetch cannot record a document view. */
export function documentDownloadHref(id: string): string {
  return `/api/v1/documents/${encodeURIComponent(id)}/download`;
}
