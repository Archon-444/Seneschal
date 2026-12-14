import { recordFontVariables } from "@/lib/recordFonts";

// Public secure-link pages use the Record look: Zilla Slab for titles, Public
// Sans for text, IBM Plex Mono for money and dates, IBM Plex Sans Arabic for
// the Arabic side (see src/lib/recordFonts.ts).
export default function LinkLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${recordFontVariables} record min-h-screen bg-desk text-ink`}>{children}</div>;
}
