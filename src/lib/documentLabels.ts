export function documentLabel(kind: string) {
  if (kind === "ID_DOCUMENT") return "ID document";
  if (kind === "POA_NOC") return "POA / NOC";
  return kind[0] + kind.slice(1).toLowerCase().replaceAll("_", " ");
}

export function documentSize(bytes: number) {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}
