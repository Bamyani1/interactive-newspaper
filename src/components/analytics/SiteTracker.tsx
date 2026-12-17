"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import {
  checkpointView,
  endView,
  noteClick,
  noteScroll,
  noteVisibility,
  startView,
  trackingDisabled,
} from "@/src/lib/analytics/client";

/**
 * Mounted once in the root layout: a page view per route, time on page and
 * scroll depth when it ends, and link clicks. Renders nothing.
 */
export function SiteTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (trackingDisabled()) return;
    startView();
  }, [pathname]);

  useEffect(() => {
    if (trackingDisabled()) return undefined;
    let scrollQueued = false;
    const onScroll = (event: Event) => {
      if (scrollQueued) return;
      scrollQueued = true;
      requestAnimationFrame(() => {
        scrollQueued = false;
        noteScroll(event.target);
      });
    };
    const onVisibility = () => {
      noteVisibility();
      if (document.visibilityState === "hidden") checkpointView();
    };
    const onPageHide = () => endView(true);
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) startView({ restored: true });
    };
    const onClick = (event: MouseEvent) => noteClick(event.target);

    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return null;
}
