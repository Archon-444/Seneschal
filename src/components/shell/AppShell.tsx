"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Sidebar } from "./Sidebar";
import { NAV_ICONS } from "./navIcons";
import { type NavItem } from "./nav";
import { UserMenu } from "./UserMenu";
import { NotificationBell } from "./NotificationBell";
import { CommandPalette } from "./CommandPalette";
import type { SearchHit } from "@/server/services/search";
import { Dropdown } from "../menu";
import { CloseIcon, MenuIcon, PanelLeftIcon } from "../icons";
import { recordFontVariables } from "@/lib/recordFonts";
import { Logo } from "../Logo";

const SIDEBAR_COOKIE = "seneschal_sidebar";
const ZONE_LABEL: Record<string, string> = { WORK: "Work", MANAGE: "Manage" };

/** The nav item whose href is the longest prefix of the current path — what the
 *  header names as the current section. */
function currentSection(nav: NavItem[], pathname: string): NavItem | undefined {
  return nav
    .filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export function AppShell({
  nav,
  isStaff,
  workspaceName,
  user,
  creates = [],
  initialCollapsed,
  initialUnread,
  signOut,
  search,
  children,
}: {
  nav: NavItem[];
  isStaff: boolean;
  workspaceName: string;
  user: { name: string; email: string; role: string };
  /** "+ New" header actions, cap-filtered for the role. Empty for personas. */
  creates?: NavItem[];
  initialCollapsed: boolean;
  initialUnread: number;
  signOut: () => Promise<void>;
  /** Global-search action; presence mounts the ⌘K palette (operator surface only). */
  search?: (q: string) => Promise<SearchHit[]>;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerTitleId = useId();
  const pathname = usePathname();
  const section = currentSection(nav, pathname);

  const closeDrawer = useCallback(() => {
    if (drawerRef.current?.open) drawerRef.current.close();
    else setDrawerOpen(false);
  }, []);

  function openDrawer() {
    const drawer = drawerRef.current;
    if (!drawer || drawer.open) return;
    drawer.showModal();
    setDrawerOpen(true);
  }

  // A native modal dialog makes the rest of the shell inert and owns the focus
  // trap. These effects cover the mobile-shell lifecycle that <dialog> cannot:
  // route changes, crossing the desktop breakpoint, and scroll restoration.
  useEffect(() => {
    closeDrawer();
  }, [pathname, closeDrawer]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeAtDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) closeDrawer();
    };
    desktop.addEventListener("change", closeAtDesktop);
    return () => desktop.removeEventListener("change", closeAtDesktop);
  }, [closeDrawer]);

  useEffect(() => {
    if (!drawerOpen) return;
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
    };
  }, [drawerOpen]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
      return next;
    });
  }

  const portal = nav.some((item) => item.href === "/portal");
  const brand = (full: boolean, onNavigate?: () => void) => (
    <Link
      href={portal ? "/portal" : "/dashboard"}
      prefetch={portal ? false : undefined}
      onClick={onNavigate}
      className={`flex min-w-0 items-center text-ink ${full ? "gap-2" : "justify-center"}`}
    >
      <Logo reversed decorative={full} className="size-8 shrink-0" />
      {full && (
        <span className="min-w-0">
          <span className="block truncate font-slab text-[20px] font-semibold leading-tight">Seneschal</span>
          {workspaceName && <span className="block truncate text-[11px] leading-tight text-ink-muted">{workspaceName}</span>}
        </span>
      )}
    </Link>
  );

  return (
    <div className="arch-shell flex min-h-screen">
      {/* Keyboard users: first Tab lands here and jumps past the chrome. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-md"
      >
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside
        aria-label="Primary navigation"
        className={`${recordFontVariables} record nav-rail sticky top-0 hidden h-dvh shrink-0 flex-col overflow-y-auto border-r border-sheet-line bg-white text-ink md:flex print:!hidden ${
          collapsed ? "w-14" : "w-56"
        }`}
      >
        <div
          className={`flex h-14 shrink-0 items-center border-b border-rule ${
            collapsed ? "justify-center px-2" : "px-3.5"
          }`}
        >
          {brand(!collapsed)}
        </div>
        <Sidebar nav={nav} isStaff={isStaff} collapsed={collapsed} />
      </aside>

      {/* Native modal semantics provide focus containment and inert background content. */}
      <dialog
        id="mobile-navigation-drawer"
        ref={drawerRef}
        aria-labelledby={drawerTitleId}
        aria-modal="true"
        onCancel={(event) => {
          event.preventDefault();
          closeDrawer();
        }}
        onClose={() => {
          setDrawerOpen(false);
          const trigger = menuTriggerRef.current;
          if (trigger?.isConnected && window.getComputedStyle(trigger).display !== "none") {
            trigger.focus();
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeDrawer();
        }}
        className="mobile-nav-drawer fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-64 max-w-[calc(100vw-3rem)] border-0 bg-transparent p-0 text-ink-soft md:hidden"
      >
        <h2 id={drawerTitleId} className="sr-only">Navigation menu</h2>
        <aside className={`${recordFontVariables} record nav-rail flex h-full flex-col overflow-y-auto bg-white text-ink shadow-xl`}>
          <div className="flex min-h-12 items-center justify-between border-b border-rule px-3 py-1.5 pl-3.5">
            {brand(true, closeDrawer)}
            <button
              autoFocus
              type="button"
              aria-label="Close navigation menu"
              onClick={closeDrawer}
              className="grid size-11 shrink-0 place-items-center rounded text-ink-soft hover:bg-desk hover:text-ink"
            >
              <CloseIcon />
            </button>
          </div>
          <Sidebar nav={nav} isStaff={isStaff} collapsed={false} mobile onNavigate={closeDrawer} />
        </aside>
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={`${recordFontVariables} record relative flex h-14 items-center gap-1 border-b sm:gap-2 border-sheet-line bg-white px-3 text-ink sm:px-4 print:hidden`}>
          <button
            ref={menuTriggerRef}
            type="button"
            aria-label="Open navigation menu"
            aria-controls="mobile-navigation-drawer"
            aria-expanded={drawerOpen}
            onClick={openDrawer}
            className="grid size-11 shrink-0 place-items-center rounded text-ink-soft hover:bg-desk md:hidden"
          >
            <MenuIcon />
          </button>
          <button
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={collapsed}
            onClick={toggleCollapsed}
            className="hidden h-8 w-8 place-items-center rounded text-ink-muted hover:bg-desk hover:text-ink md:grid"
          >
            <PanelLeftIcon />
          </button>
          {section && (
            <div className="hidden min-w-0 items-center gap-1.5 text-[12.5px] sm:flex" aria-label="Current section">
              {section.zone && (
                <>
                  <span className="text-ink-muted">{ZONE_LABEL[section.zone]}</span>
                  <span className="text-ink-muted">/</span>
                </>
              )}
              <span className="truncate font-medium text-ink">{section.label}</span>
            </div>
          )}
          <div className="flex min-w-0 flex-1 justify-center sm:px-2">
            {portal && <Link prefetch={false} href="/portal" aria-label="Seneschal home" className="flex min-h-11 min-w-11 items-center justify-center gap-2 md:hidden">
              <Logo decorative className="size-6 shrink-0" />
              <span className="hidden font-slab text-lg font-semibold min-[360px]:inline">Seneschal</span>
            </Link>}
            {search && <CommandPalette search={search} />}
          </div>
          {creates.length > 0 && (
            <Dropdown
              label="Create new"
              align="right"
              buttonClassName="flex size-11 items-center justify-center gap-1.5 sm:h-8 sm:w-auto rounded border border-ink bg-ink px-2.5 text-[13px] font-medium text-white hover:bg-ink-soft"
              panelClassName="sm:w-56 overflow-y-auto rounded border border-sheet-line bg-white py-1 shadow-md"
              button={
                <>
                  <span className="text-base leading-none" aria-hidden="true">+</span>
                  <span className="hidden sm:inline">New</span>
                </>
              }
            >
              {(close) =>
                creates.map((c) => {
                  const Glyph = NAV_ICONS[c.icon];
                  return (
                    <Link
                      key={c.href}
                      href={c.href}
                      role="menuitem"
                      tabIndex={-1}
                      onClick={close}
                      className="flex items-center gap-2 px-3 py-1.5 text-[13px] max-sm:min-h-11 text-ink-soft hover:bg-desk"
                    >
                      <Glyph className="shrink-0 text-ink-soft" /> {c.label}
                    </Link>
                  );
                })
              }
            </Dropdown>
          )}
          <NotificationBell nav={nav} initialUnread={initialUnread} portal={portal} />
          <UserMenu
            name={user.name}
            email={user.email}
            role={user.role}
            workspaceName={workspaceName}
            signOut={signOut}
          />
        </header>
        <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-5 outline-none sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
