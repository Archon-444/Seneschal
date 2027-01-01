"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CloseIcon } from "../icons";
import type { SearchHit } from "@/server/services/search";

const GROUP_LABEL: Record<SearchHit["type"], string> = {
  property: "Properties",
  contact: "Contacts",
  client: "Clients",
};

export function CommandPalette({ search }: { search: (q: string) => Promise<SearchHit[]> }) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [response, setResponse] = useState<{ query: string; hits: SearchHit[]; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState(0);
  const query = q.trim();
  // A new search must never let Enter open a previous result, even while
  // waiting for the debounce timer, the server action or a shorter query.
  const result = response?.query === query ? response : null;
  const hits = result?.hits ?? [];
  const current = hits[active];
  const activeId = current ? `${listId}-${active}` : undefined;
  const status = query.length < 2 ? "Type at least two characters to search."
    : !result ? "Searching…"
    : result.failed ? "Search is unavailable."
    : hits.length ? `${hits.length} result${hits.length === 1 ? "" : "s"}`
    : `No matches for “${query}”.`;

  const open = useCallback(() => {
    if (document.querySelector("dialog[open]")) return;
    dialogRef.current?.showModal();
    inputRef.current?.focus();
  }, []);

  function close() {
    dialogRef.current?.close();
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialogRef.current?.open) close();
        else open();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (query.length < 2) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const hits = await search(query);
        if (!ignore) setResponse({ query, hits });
      } catch {
        if (!ignore) setResponse({ query, hits: [], failed: true });
      }
    }, 200);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [query, search, attempt]);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function updateQuery(value: string) {
    if (value.trim() !== query) {
      setResponse(null);
      setActive(0);
    }
    setQ(value);
  }

  function go(hit: SearchHit) {
    close();
    router.push(hit.href);
  }

  function onInputKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!hits.length || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + hits.length) % hits.length);
    } else if (e.key === "Enter" && current) {
      e.preventDefault();
      go(current);
    }
  }

  const groups = (["property", "contact", "client"] as const)
    .map((type) => ({ type, items: hits.filter((h) => h.type === type) }))
    .filter((g) => g.items.length > 0);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        className="flex h-11 w-full min-w-0 max-w-sm items-center gap-1.5 rounded border border-sheet-line bg-desk px-2 text-[13px] text-ink-soft hover:border-ink-muted hover:bg-white sm:h-8 sm:gap-2 sm:px-2.5 sm:text-[12.5px] sm:text-ink-muted"
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className="flex-1 truncate text-left"><span className="sm:hidden">Search</span><span className="hidden sm:inline">Search properties, contacts, clients</span></span>
        <kbd aria-hidden className="figure hidden rounded-sm border border-sheet-line bg-white px-1 text-[10px] text-ink-muted md:inline">⌘K</kbd>
      </button>
      <dialog
        ref={dialogRef}
        onClose={(event) => {
          if (event.currentTarget.open) return;
          updateQuery("");
          // An opening shortcut can dismiss the menu that held the original focus.
          // Chromium may still report the closing dialog's input as active here.
          const active = document.activeElement;
          if (active === document.body || event.currentTarget.contains(active)) triggerRef.current?.focus();
        }}
        aria-label="Search records"
        className="seneschal-dialog mx-auto mt-3 max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-lg flex-col overflow-hidden rounded-md border border-sheet-line bg-white p-0 text-ink shadow-lg open:flex sm:mt-[10dvh] sm:max-h-[80dvh]"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-sheet-line px-3 py-2">
          <input
            ref={inputRef}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hits.length > 0}
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-label="Search properties, contacts and clients"
            aria-describedby={`${listId}-status`}
            value={q}
            onChange={(e) => updateQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="Property, contact or client"
            autoComplete="off"
            enterKeyHint="go"
            className="h-11 min-w-0 flex-1 rounded bg-desk px-2.5 text-base placeholder:text-ink-muted"
          />
          <button type="button" aria-label="Close search" onClick={close}
            className="grid size-11 shrink-0 place-items-center rounded text-ink-soft hover:bg-desk">
            <CloseIcon />
          </button>
        </div>
        <div id={listId} role="listbox" aria-label="Results" hidden={!hits.length}
          className="min-h-0 overflow-y-auto overscroll-contain p-2">
          {groups.map((group) => (
            <div key={group.type} role="group" aria-label={GROUP_LABEL[group.type]} className="mb-1">
              <p aria-hidden className="px-2 pb-1 pt-2 text-xs font-medium text-ink-muted">{GROUP_LABEL[group.type]}</p>
              {group.items.map((hit) => {
                const index = hits.indexOf(hit);
                return (
                  <button
                    key={`${hit.type}-${hit.id}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    id={`${listId}-${index}`}
                    aria-selected={index === active}
                    onMouseMove={() => setActive(index)}
                    onClick={() => go(hit)}
                    className={`flex min-h-11 w-full flex-col justify-center gap-x-3 gap-y-0.5 rounded border-l-[3px] px-2 py-2 text-left text-sm [overflow-wrap:anywhere] sm:flex-row sm:items-baseline sm:justify-between ${
                      index === active ? "border-ink bg-desk text-ink" : "border-transparent text-ink-soft"
                    }`}
                  >
                    <span className="font-semibold">{hit.label}</span>
                    {hit.sub && <span className="text-[13px] text-ink-muted">{hit.sub}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-sheet-line px-4 py-3 text-xs text-ink-soft">
          <span id={`${listId}-status`} role="status" className="max-h-16 overflow-y-auto [overflow-wrap:anywhere]">{status}</span>
          {result?.failed ? (
            <button type="button" className="min-h-11 rounded border border-sheet-line px-3 text-sm font-medium text-ink hover:bg-desk"
              onClick={() => {
                setResponse(null);
                setAttempt((value) => value + 1);
                inputRef.current?.focus();
              }}>
              Retry search
            </button>
          ) : <span aria-hidden className="hidden sm:inline">↑↓ navigate · Enter to open · Esc to close</span>}
        </div>
      </dialog>
    </>
  );
}
