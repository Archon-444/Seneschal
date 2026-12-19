import type { ReactNode } from "react";

/** Common hierarchy for an operator's work list. The summary describes the current scope. */
export function WorkspaceHeader({ title, summary, actions }: {
  title: string;
  summary: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 sm:mb-5">
      <div className="min-w-0">
        <h1 className="font-slab text-[28px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">{title}</h1>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{summary}</p>
      </div>
      {actions}
    </header>
  );
}

export function WorkspaceFilters({ label, items }: {
  label: string;
  items: { href: string; label: string; count?: number; active: boolean }[];
}) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap items-center gap-x-3 border-b border-rule sm:gap-x-5">
      {items.map((item) => (
        <a
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`inline-flex min-h-11 min-w-11 items-center gap-1.5 border-b-[3px] text-[13px] sm:text-sm ${
            item.active ? "border-gold-500 font-semibold text-ink" : "border-transparent text-ink-soft hover:border-sheet-line hover:text-ink"
          }`}
        >
          {item.label}
          {item.count !== undefined && (
            <span className={`figure rounded-sm px-1 text-xs sm:px-1.5 ${item.active ? "bg-ink text-white" : "bg-rule text-ink-soft"}`}>{item.count}</span>
          )}
        </a>
      ))}
    </nav>
  );
}
