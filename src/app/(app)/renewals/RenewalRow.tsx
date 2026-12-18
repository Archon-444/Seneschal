"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "@/components/icons";

/** Only the disclosure is interactive. The unit and task links work independently. */
export function RenewalRow({ unit, columns, children, details }: {
  unit: string;
  columns: string;
  children: ReactNode;
  details: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <li className={`border-l-[3px] ${open ? "border-l-gold-500 bg-desk" : "border-l-transparent hover:bg-desk/60"}`}>
      <div className={`relative grid items-center gap-x-2 gap-y-1 py-3 pl-3 sm:pl-5 lg:gap-x-4 lg:py-3.5 ${columns}`}>
        {children}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={`Details for ${unit}`}
          onClick={() => setOpen(!open)}
          className="col-start-3 row-span-2 row-start-1 grid min-h-11 cursor-pointer place-items-center text-ink-soft after:absolute after:inset-0 focus-visible:-outline-offset-2 lg:col-start-5 lg:row-span-1"
        >
          <ChevronDownIcon className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      <div id={id} hidden={!open} className="mx-3 border-t border-sheet-line py-4 sm:mx-5">{details}</div>
    </li>
  );
}
