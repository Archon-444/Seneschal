import { IBM_Plex_Sans_Arabic, Zilla_Slab } from "next/font/google";

// The Record look's own faces: Zilla Slab for titles, IBM Plex Sans Arabic for
// the Arabic side. Public Sans and IBM Plex Mono come from the root layout.
// Self-hosted via next/font; no runtime fetch. Shared by the public link pages
// and by operator screens that have moved to the Record look.
const zillaSlab = Zilla_Slab({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-zilla-slab",
  display: "swap",
});
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-arabic",
  display: "swap",
});

/** Class names that define the Record font variables; put them on the `.record` wrapper. */
export const recordFontVariables = `${zillaSlab.variable} ${plexArabic.variable}`;
