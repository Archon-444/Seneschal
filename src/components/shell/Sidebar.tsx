"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { NAV_ICONS, type IconKey } from "./navIcons";
import { type NavItem } from "./nav";
import { ChevronDownIcon } from "../icons";

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar({
  nav,
  isStaff,
  collapsed,
  mobile = false,
  onNavigate,
}: {
  nav: NavItem[];
  isStaff: boolean;
  collapsed: boolean;
  mobile?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [more, setMore] = useState<{ path: string; open: boolean } | null>(null);

  const link = (item: { href: string; label: string; icon: IconKey }) => {
    const active = item.href === "/portal"
      ? pathname === "/portal" || pathname.startsWith("/portal/tenancies/")
      : isActive(pathname, item.href);
    const Glyph = NAV_ICONS[item.icon];
    const base = `flex items-center rounded px-2.5 text-[13px] transition-colors ${mobile ? "min-h-11 py-2" : "h-9"}`;
    const tone = active ? "nav-current font-medium" : "text-ink-soft hover:bg-desk hover:text-ink";
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        title={collapsed ? item.label : undefined}
        aria-label={collapsed ? item.label : undefined}
        className={`${base} ${tone} ${collapsed ? "justify-center" : "gap-2.5"}`}
      >
        <Glyph className="shrink-0" />
        {!collapsed && item.label}
      </Link>
    );
  };

  // Persona rails (TENANT_NAV / LANDLORD_NAV) carry no zone — render them flat, as before.
  const zoned = nav.some((i) => i.zone);
  const consoleBlock = isStaff && (
    // The platform console is a context-switch OUT of the workspace, not a feature: a divider
    // above it and its own "Platform" heading mark it as leaving the workspace plane.
    <div className="mt-auto border-t border-rule px-2 pt-2 pb-1">
      {!collapsed && <div className="px-2.5 pb-1 pt-1 text-[11px] font-medium text-ink-muted">Platform</div>}
      {link({ href: "/admin", label: "Platform console", icon: "staff" })}
    </div>
  );

  if (!zoned) {
    return (
      <nav className="flex flex-1 flex-col px-2 py-3">
        <div className="space-y-0.5">{nav.map((item) => link(item))}</div>
        {consoleBlock}
      </nav>
    );
  }

  const work = nav.filter((i) => i.zone === "WORK");
  const primary = work.filter((i) => i.tier !== "secondary");
  const secondary = work.filter((i) => i.tier === "secondary");
  const manage = nav.filter((i) => i.zone === "MANAGE");
  const secondaryActive = secondary.some((i) => isActive(pathname, i.href));
  const showSecondary = more?.path === pathname ? more.open : secondaryActive;

  const header = (label: string) =>
    collapsed ? (
      <div className="mx-1 my-2 border-t border-rule" />
    ) : (
      <div className="px-2.5 pb-1.5 pt-3 font-slab text-[15px] font-semibold text-ink">{label}</div>
    );

  return (
    <nav className="flex flex-1 flex-col px-2 py-2">
      <div className="space-y-0.5">
        {primary.length > 0 && header("Work")}
        {primary.map((item) => link(item))}

        {secondary.length > 0 &&
          (collapsed ? (
            // No labels when collapsed — a disclosure makes no sense, so show the glyphs directly.
            secondary.map((item) => link(item))
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMore({ path: pathname, open: !showSecondary })}
                aria-expanded={showSecondary}
                className={`flex w-full items-center gap-2.5 rounded px-2.5 text-[13px] text-ink-soft transition-colors hover:bg-desk hover:text-ink ${
                  mobile ? "min-h-11 py-2" : "h-9"
                }`}
              >
                <ChevronDownIcon className={`shrink-0 transition-transform ${showSecondary ? "" : "-rotate-90"}`} />
                More
              </button>
              {showSecondary && secondary.map((item) => link(item))}
            </>
          ))}

        {manage.length > 0 && header("Manage")}
        {manage.map((item) => link(item))}
      </div>
      {!mobile && !collapsed && (
        <div aria-hidden className="mt-auto max-h-40 flex-1 bg-[url('/arch-skyline.svg')] bg-contain bg-bottom bg-no-repeat" />
      )}
      {consoleBlock}
    </nav>
  );
}
