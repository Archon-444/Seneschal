"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

// Action menus use arrow keys and one Tab stop. A panel with mixed content
// (notifications, loading and empty states) keeps its ordinary document order.
export function Dropdown({
  label,
  button,
  buttonClassName = "",
  panelClassName = "",
  align = "right",
  kind = "menu",
  children,
}: {
  label: string;
  button: ReactNode;
  buttonClassName?: string;
  panelClassName?: string;
  align?: "left" | "right";
  kind?: "menu" | "region";
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const startAtEnd = useRef(false);
  const panelId = useId();
  const isMenu = kind === "menu";

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: Event) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    const panel = panelRef.current!;
    const items = panel.querySelectorAll<HTMLElement>('[role="menuitem"]');
    (items[startAtEnd.current ? items.length - 1 : 0] ?? panel).focus();
    startAtEnd.current = false;
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (!isMenu) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        startAtEnd.current = event.key === "ArrowUp";
        setOpen(true);
      }
      return;
    }
    if (event.key === "Tab" && event.shiftKey) {
      event.preventDefault();
      close();
      return;
    }
    const items = Array.from(panelRef.current!.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const index = items.indexOf(document.activeElement as HTMLElement);
    const destinations: Record<string, number> = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    const item = items[destinations[event.key]];
    if (item) {
      event.preventDefault();
      item.focus();
    }
  }

  return (
    <div ref={rootRef} className="sm:relative" onKeyDown={handleKey}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup={isMenu ? "menu" : undefined}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={buttonClassName}
      >
        {button}
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role={kind}
          aria-label={label}
          tabIndex={-1}
          className={`header-panel absolute z-50 max-h-[calc(100dvh-4.5rem)] max-sm:inset-x-3 max-sm:top-full sm:mt-2 ${align === "right" ? "sm:right-0" : "sm:left-0"} ${panelClassName}`}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}
