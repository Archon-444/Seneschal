"use client";

import Link from "next/link";
import { Dropdown } from "../menu";
import { ChevronDownIcon, GearIcon, SignOutIcon, UserIcon } from "../icons";

function initials(name: string, email: string): string {
  const source = name?.trim() || email;
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

const ROLE_LABEL: Record<string, string> = {
  WORKSPACE_ADMIN: "Admin",
  MANAGER: "Manager",
  FIDUCIARY: "Fiduciary",
  CLIENT_VIEWER: "Client viewer",
  AGENT: "Agent",
  MANAGING_AGENT: "Managing agent",
  LICENSED_PARTNER: "Partner",
  VENDOR: "Vendor",
  LANDLORD: "Landlord",
  TENANT: "Tenant",
  AUDITOR: "Auditor",
};

export function UserMenu({
  name,
  email,
  role,
  workspaceName,
  signOut,
}: {
  name: string;
  email: string;
  role: string;
  workspaceName: string;
  signOut: () => Promise<void>;
}) {
  const itemClass =
    "flex items-center gap-2 px-3 py-1.5 text-[13px] text-ink-soft hover:bg-desk focus:bg-desk focus:outline-none";
  return (
    <Dropdown
      label="Account menu"
      align="right"
      buttonClassName="flex h-8 items-center gap-2 rounded px-1.5 text-left hover:bg-desk"
      panelClassName="w-60 overflow-hidden rounded border border-sheet-line bg-white py-1 shadow-md"
      button={
        <>
          <span className="figure grid h-6 w-6 place-items-center rounded-full bg-ink text-[10px] font-semibold text-white">
            {initials(name, email)}
          </span>
          <span className="hidden min-w-0 sm:block">
            <span className="block max-w-48 truncate text-[12.5px] text-ink">{name || email}</span>
          </span>
          <ChevronDownIcon className="hidden text-ink-muted sm:block" />
        </>
      }
    >
      {(close) => (
        <>
          <div className="border-b border-sheet-line px-3 py-2">
            <div className="truncate text-[13px] font-medium text-ink">{name || email}</div>
            <div className="truncate text-xs text-ink-muted">{email}</div>
            <div className="mt-1 truncate text-xs text-ink-muted">
              {workspaceName ? `${workspaceName} · ` : ""}{ROLE_LABEL[role] ?? role}
            </div>
          </div>
          {role !== "TENANT" && role !== "LANDLORD" && (
            <>
              <Link href="/settings#profile" role="menuitem" onClick={close} className={itemClass}>
                <UserIcon /> Profile
              </Link>
              <Link href="/settings" role="menuitem" onClick={close} className={itemClass}>
                <GearIcon /> Settings
              </Link>
            </>
          )}
          <form action={signOut} className="border-t border-sheet-line">
            <button type="submit" role="menuitem" className={`${itemClass} w-full text-gap`}>
              <SignOutIcon /> Sign out
            </button>
          </form>
        </>
      )}
    </Dropdown>
  );
}
