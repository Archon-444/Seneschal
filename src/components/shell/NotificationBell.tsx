"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dropdown } from "../menu";
import { BellIcon, CheckAllIcon, ChevronDownIcon } from "../icons";
import { shouldApplyCount } from "./notificationBadge";
import { notificationHref } from "./notificationHref";

const POLL_MS = 60_000;

interface FeedItem {
  id: string;
  subject: string | null;
  category: string | null;
  relatedType: string | null;
  relatedId: string | null;
  urgent: boolean;
  readAt: string | null;
  createdAt: string;
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Asia/Dubai",
    day: "2-digit",
    month: "short",
  });
}

type FeedNavigation = { nav: readonly { href: string }[] };
export function NotificationBell({ nav, initialUnread, portal = false }: FeedNavigation & { initialUnread: number; portal?: boolean }) {
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<FeedItem[] | null>(null);

  // Monotonic sequence so out-of-order async responses settle to the newest write.
  const seqRef = useRef(0);
  const appliedRef = useRef(0);
  // Suspend interval polling while the user's own mark POSTs are outstanding.
  const pendingMarks = useRef(0);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/notifications?limit=8", { cache: "no-store" });
    if (res.ok) setItems(((await res.json()).items as FeedItem[]) ?? []);
  }, []);

  const refreshCount = useCallback(async () => {
    const mySeq = ++seqRef.current;
    const res = await fetch("/api/v1/notifications/unread-count", { cache: "no-store" });
    if (!res.ok) return;
    const count = (await res.json()).count as number;
    if (shouldApplyCount(mySeq, appliedRef.current)) {
      appliedRef.current = mySeq;
      setUnread(count);
    }
  }, []);

  async function markRead(id: string) {
    setItems((prev) => prev?.map((i) => (i.id === id ? { ...i, readAt: new Date().toISOString() } : i)) ?? null);
    appliedRef.current = ++seqRef.current;
    setUnread((n) => Math.max(0, n - 1));
    pendingMarks.current += 1;
    try {
      await fetch(`/api/v1/notifications/${id}/read`, { method: "POST" });
    } finally {
      pendingMarks.current -= 1;
    }
    await refreshCount();
  }

  async function markAll() {
    setItems((prev) => prev?.map((i) => ({ ...i, readAt: i.readAt ?? new Date().toISOString() })) ?? null);
    appliedRef.current = ++seqRef.current;
    setUnread(0);
    pendingMarks.current += 1;
    try {
      await fetch("/api/v1/notifications/read-all", { method: "POST" });
    } finally {
      pendingMarks.current -= 1;
    }
    await refreshCount();
  }

  // Opening the panel loads items and reconciles the badge immediately.
  const onPanelOpen = useCallback(() => {
    void load();
    void refreshCount();
  }, [load, refreshCount]);

  // Live badge: poll the count while the tab is visible, and reconcile on focus.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const tick = () => {
      if (pendingMarks.current === 0) void refreshCount();
    };
    const start = () => {
      if (timer === null) timer = setInterval(tick, POLL_MS);
    };
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        void refreshCount();
        start();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) start();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [refreshCount]);

  return (
    <Dropdown
      label={`Notifications${unread ? `, ${unread} unread` : ""}`}
      kind="region"
      align="right"
      buttonClassName="relative grid size-11 sm:size-8 place-items-center rounded text-ink-soft hover:bg-desk hover:text-ink"
      panelClassName="sm:w-80 overflow-y-auto rounded border border-sheet-line bg-white shadow-md"
      button={
        <>
          <BellIcon />
          {unread > 0 && (
            <span className="figure absolute right-0 top-0 sm:-right-0.5 sm:-top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-gap px-1 text-[10px] font-semibold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </>
      }
    >
      {(close) => (
        <BellPanel
          nav={nav}
          portal={portal}
          items={items}
          onOpen={onPanelOpen}
          onMarkRead={markRead}
          onMarkAll={markAll}
          unread={unread}
          onClose={close}
        />
      )}
    </Dropdown>
  );
}

function BellPanel({
  nav,
  portal,
  items,
  unread,
  onOpen,
  onMarkRead,
  onMarkAll,
  onClose,
}: FeedNavigation & {
  portal: boolean;
  items: FeedItem[] | null;
  unread: number;
  onOpen: () => void;
  onMarkRead: (id: string) => void;
  onMarkAll: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    onOpen();
  }, [onOpen]);

  return (
    <div>
      <div className="flex items-center justify-between border-b border-sheet-line px-3 py-2">
        <span className="text-[13px] font-semibold text-ink">Notifications</span>
        {unread > 0 && (
          <button
            type="button"
            onClick={() => {
              onMarkAll();
              onClose();
            }}
            className="flex items-center gap-1 text-xs max-sm:min-h-11 text-ink-soft hover:text-ink"
          >
            <CheckAllIcon width={14} height={14} /> Mark all read
          </button>
        )}
      </div>
      <div className="sm:max-h-80 sm:overflow-y-auto">
        {items === null ? (
          <p role="status" className="px-3 py-6 text-center text-sm text-ink-muted">Loading…</p>
        ) : items.length === 0 ? (
          <p role="status" className="px-3 py-6 text-center text-sm text-ink-muted">You&apos;re all caught up.</p>
        ) : (
          items.map((it) => {
            const href = portal
              ? it.relatedType === "TENANCY" && it.relatedId ? `/portal/tenancies/${encodeURIComponent(it.relatedId)}` : null
              : notificationHref(it, nav);
            const tone = it.readAt
              ? "border-l-transparent"
              : it.urgent
                ? "border-l-claret-500 bg-gap/[0.04]"
                : "border-l-navy-900 bg-desk/60";
            const cls = `group flex w-full items-center gap-2 border-b border-l-2 border-sheet-line/60 px-3 py-2 text-left hover:bg-desk ${tone}`;
            const inner = (
              <>
                <span className="min-w-0 flex-1">
                  {!it.readAt && <span className="sr-only">Unread. </span>}
                  {it.urgent && <span className="sr-only">Urgent. </span>}
                  <span className={`block [overflow-wrap:anywhere] text-sm ${it.readAt ? "text-ink-muted" : "text-ink"}`}>
                    {it.subject ?? "Notification"}
                  </span>
                  <span className="figure block text-[11px] text-ink-muted">{shortDate(it.createdAt)}</span>
                </span>
                {href && (
                  <ChevronDownIcon
                    width={14}
                    height={14}
                    className="shrink-0 -rotate-90 text-ink-muted transition-colors group-hover:text-ink-soft"
                  />
                )}
              </>
            );
            // Clicking marks read (optimistically) AND navigates to the related item when there is
            // one; a target-less item (e.g. a digest) stays a plain mark-read button.
            return href ? (
              <Link
                key={it.id}
                href={href}
                onClick={() => {
                  onMarkRead(it.id);
                  onClose();
                }}
                className={cls}
              >
                {inner}
              </Link>
            ) : (
              <button key={it.id} type="button" onClick={() => onMarkRead(it.id)} className={cls}>
                {inner}
              </button>
            );
          })
        )}
      </div>
      {!portal && <Link
        href="/notifications"
        onClick={onClose}
        className="flex min-h-11 items-center justify-center border-t border-sheet-line px-3 py-2 text-center text-sm text-ink-soft hover:bg-desk hover:text-ink"
      >
        See all
      </Link>}
    </div>
  );
}
