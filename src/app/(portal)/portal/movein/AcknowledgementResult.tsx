"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** After confirmation the trigger no longer exists. Continue from the new
 * result, leaving focus alone for handovers acknowledged on earlier visits. */
export function AcknowledgementResult({ acknowledged, children }: { acknowledged: boolean; children: ReactNode }) {
  const previous = useRef(acknowledged);
  const receipt = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!previous.current && acknowledged) receipt.current?.focus();
    previous.current = acknowledged;
  }, [acknowledged]);

  return acknowledged
    ? <p ref={receipt} tabIndex={-1} role="status" className="text-sm font-medium text-onfile">You have acknowledged this condition record.</p>
    : children;
}
