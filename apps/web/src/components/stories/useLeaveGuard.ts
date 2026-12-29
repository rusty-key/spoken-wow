"use client";

import { useEffect } from "react";

import { guardLeaving } from "@/lib/leave-guard";

/** Asks before unsaved work is left behind, by closing the page, a link, the language switch or signing out. The browser's Back is not covered. */
export function useLeaveGuard(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return;
    const ask = () => window.confirm("Leave without saving your changes?");
    const close = (event: BeforeUnloadEvent) => event.preventDefault();
    // Captured, since the router follows a link without unloading the page.
    const follow = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (link.getAttribute("href")!.startsWith("#")) return;
      if (ask()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("beforeunload", close);
    document.addEventListener("click", follow, true);
    const release = guardLeaving(ask);
    return () => {
      release();
      window.removeEventListener("beforeunload", close);
      document.removeEventListener("click", follow, true);
    };
  }, [unsaved]);
}
