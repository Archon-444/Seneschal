"use client";

import { useEffect, useRef } from "react";

// Fragment navigation can finish before streamed content has mounted.
// Restore focus only when the user hasn't already moved to another control.
function useFragmentFocus<T extends HTMLElement>(id: string) {
  const target = useRef<T>(null);
  useEffect(() => {
    if (window.location.hash === `#${id}` && document.activeElement === document.body) {
      target.current?.focus();
    }
  }, [id]);
  return target;
}

export function RecordTarget({ id, title, describedBy, className = "scroll-mt-8" }: {
  id: string; title: string; describedBy?: string; className?: string;
}) {
  const target = useFragmentFocus<HTMLSpanElement>(id);
  return <span ref={target} id={id} tabIndex={-1} aria-describedby={describedBy} className={className}>{title}</span>;
}

export function RecordTargetLink({ id, href, className, children }: {
  id: string; href: string; className: string; children: React.ReactNode;
}) {
  const target = useFragmentFocus<HTMLAnchorElement>(id);
  return <a ref={target} id={id} href={href} className={className}>{children}</a>;
}
