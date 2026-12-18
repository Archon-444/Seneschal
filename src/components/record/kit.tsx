import Link from "next/link";
import type { ReactNode } from "react";
import { formatAed } from "@/lib/money";
import { recordFontVariables } from "@/lib/recordFonts";

// The Record look for operator screens: grey-green desk, white sheets, Zilla
// Slab titles, Public Sans text, IBM Plex Mono figures. Every piece reads the
// Record tokens in globals.css (desk, sheet-line, rule, ink*, seal, onfile,
// pending, gap, gate-open) and nothing from the operator kit in ui.tsx: a screen
// uses one register or the other, never both (CLAUDE.md).

/** Wraps a moved operator screen: the desk ground bleeds to the edges of the
 *  shell's main area, and the Record fonts and radii apply inside. */
export function RecordScope({ children }: { children: ReactNode }) {
  return (
    <div className={`${recordFontVariables} record -mx-4 -my-5 min-h-[calc(100%+2.5rem)] bg-desk px-4 pb-10 pt-5 text-ink sm:-mx-6 sm:px-6`}>
      {children}
    </div>
  );
}

/** A white sheet on the desk. */
export function Sheet({
  children,
  className = "",
  as: Tag = "section",
  label,
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "article" | "div";
  label?: string;
}) {
  return (
    <Tag aria-label={label} className={`rounded-md border border-sheet-line bg-white px-5 py-5 sm:px-6 ${className}`}>
      {children}
    </Tag>
  );
}

/** A sheet's heading row: slab title, optional fact on the right. */
export function SheetHeading({
  children,
  meta,
  level = 2,
  className = "",
}: {
  children: ReactNode;
  meta?: ReactNode;
  level?: 2 | 3;
  className?: string;
}) {
  const Tag = level === 2 ? "h2" : "h3";
  return (
    <div className={`mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 ${className}`}>
      <Tag className={`font-slab font-semibold leading-tight text-ink ${level === 2 ? "text-[19px]" : "text-[16px]"}`}>{children}</Tag>
      {meta && <div className="text-[13px] text-ink-soft">{meta}</div>}
    </div>
  );
}

/** Secondary text under a heading: a fact or a rule, never a tagline. */
export function SheetNote({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`text-[13px] leading-relaxed text-ink-soft ${className}`}>{children}</p>;
}

export type RecordButtonVariant = "primary" | "secondary" | "quiet" | "danger";
type Variant = RecordButtonVariant;

const BUTTON: Record<Variant, string> = {
  primary: "border border-ink bg-ink font-semibold text-white hover:bg-ink-soft",
  secondary: "border border-sheet-line bg-white font-medium text-ink hover:bg-desk",
  quiet: "border border-transparent font-medium text-ink underline-offset-2 hover:underline",
  // A permanent register entry that records something went wrong (a bounce).
  danger: "border border-gap bg-gap font-semibold text-white hover:bg-gap/90",
};

export function recordButtonClass(variant: Variant = "primary", className = ""): string {
  const shape = variant === "quiet" ? "h-auto px-0 max-sm:min-h-11" : "min-h-11 px-3.5 py-1.5 sm:min-h-9";
  return `inline-flex items-center justify-center gap-2 text-center [overflow-wrap:anywhere] rounded-md text-[13.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${shape} ${BUTTON[variant]} ${className}`;
}

export function RecordButton({
  children,
  variant = "primary",
  className = "",
  ...rest
}: { children: ReactNode; variant?: Variant; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={recordButtonClass(variant, className)}>
      {children}
    </button>
  );
}

export function RecordLinkButton({
  href,
  children,
  variant = "secondary",
  className = "",
}: {
  href: string;
  children: ReactNode;
  variant?: Variant;
  className?: string;
}) {
  // API routes are downloads (evidence pack, CSV), not pages: a plain anchor,
  // so next/link does not prefetch them as an RSC payload (which 500s).
  if (href.startsWith("/api/")) {
    return (
      <a href={href} className={recordButtonClass(variant, className)}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={recordButtonClass(variant, className)}>
      {children}
    </Link>
  );
}

export const recordInputClass =
  "h-9 w-full min-w-0 rounded-md border border-sheet-line bg-white px-2.5 text-[14px] text-ink placeholder:text-ink-muted focus:border-ink focus:outline-none";

export function RecordField({
  label,
  hint,
  children,
  required = false,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`flex min-w-[12rem] flex-col gap-1 text-[13px] text-ink-soft ${className}`}>
      <span>
        {label}
        {required && <span aria-hidden className="text-gap"> *</span>}
      </span>
      {children}
      {hint && <span className="text-[12px] text-ink-muted">{hint}</span>}
    </label>
  );
}

/** Money in the Record register: mono, AED first. */
export function Figure({ amount, className = "" }: { amount: number; className?: string }) {
  return <span className={`figure whitespace-nowrap ${className}`}>{formatAed(amount)}</span>;
}

/** A plain ruled table: sentence-case header in muted ink, hairline rows. */
export function RecordTable({ label, headers, children, className = "" }: { label: string; headers: string[]; children: ReactNode; className?: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={`relative overflow-x-auto ${className}`}>
      <table className="w-full border-collapse text-left text-[13.5px]">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col" className="pb-2 pr-4 text-[12px] font-medium text-ink-muted last:pr-0">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function RecordCell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`border-t border-rule py-2.5 pr-4 align-top last:pr-0 ${className}`}>{children}</td>;
}

export type ChipTone = "onfile" | "pending" | "gap" | "neutral";

const CHIP_DOT: Record<ChipTone, string> = {
  onfile: "bg-onfile",
  pending: "bg-pending",
  gap: "bg-gap",
  neutral: "border border-ink-muted bg-white",
};

/** A status in words, led by a small square in its colour. */
export function Chip({ tone = "neutral", children }: { tone?: ChipTone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-ink-soft">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-[1px] ${CHIP_DOT[tone]}`} />
      {children}
    </span>
  );
}

const CALLOUT: Record<ChipTone, string> = {
  onfile: "border-onfile/40 bg-onfile-tint/60",
  pending: "border-pending/40 bg-pending-tint/50",
  gap: "border-gap/40 bg-gap-tint/60",
  neutral: "border-rule bg-desk/50",
};

/** A short framed statement: read-only notes, waiting states, outcomes. */
export function Callout({
  tone = "neutral",
  title,
  children,
  role,
}: {
  tone?: ChipTone;
  title?: string;
  children: ReactNode;
  role?: "status" | "note";
}) {
  return (
    <div role={role} className={`rounded-md border px-4 py-3 text-[13.5px] leading-relaxed text-ink-soft ${CALLOUT[tone]}`}>
      {title && <h2 className="mb-0.5 text-[14px] font-semibold text-ink">{title}</h2>}
      {children}
    </div>
  );
}

/** A citation mark in the seal colour, pointing at a numbered note. */
export function Cite({ n }: { n: number }) {
  return <sup className="figure ml-0.5 text-[10.5px] font-semibold text-seal">{n}</sup>;
}

/** The numbered notes a screen's citation marks point to. */
export function CiteNotes({ notes }: { notes: { n: number; text: ReactNode }[] }) {
  return (
    <ol className="space-y-1 text-[12.5px] leading-relaxed text-ink-soft">
      {notes.map((note) => (
        <li key={note.n} className="grid grid-cols-[1.1rem_minmax(0,1fr)] items-baseline">
          <span className="figure text-[11px] font-semibold text-seal">{note.n}</span>
          <span>{note.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** Scope and legal notes at the foot of a screen. */
export function RecordFootnote({ children }: { children: ReactNode }) {
  return <p className="mt-8 max-w-3xl border-t border-sheet-line pt-3 text-[12.5px] leading-relaxed text-ink-muted">{children}</p>;
}

/** Folder tabs over one white panel: the views of one file. Each tab is a link
 *  (the view lives in the URL), so the server renders only the open view. */
export function FolderTabs({
  label,
  tabs,
  current,
  children,
}: {
  label: string;
  tabs: { value: string; label: string; href: string }[];
  current: string;
  children: ReactNode;
}) {
  return (
    <div>
      <nav aria-label={label} className="flex flex-wrap gap-0.5">
        {tabs.map((tab) => {
          const active = tab.value === current;
          return (
            <Link
              key={tab.value}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-11 items-center rounded-t-lg sm:min-h-10 px-3 text-[14px] sm:px-4 ${
                active
                  ? "z-10 -mb-px border border-b-white border-sheet-line bg-white font-semibold text-ink"
                  : "text-ink-soft hover:bg-white/60 hover:text-ink"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <div className="rounded-b-lg rounded-tr-lg border border-sheet-line bg-white px-5 py-6 sm:px-7">{children}</div>
    </div>
  );
}
