"use client";

import { useEffect } from "react";
import { track } from "@/src/lib/analytics/client";

// React may run the effect twice for one page; log each missing page once.
let lastLogged = { href: "", at: 0 };

/** Logs a missing page and the page whose link led there. Renders nothing. */
export function NotFoundTracker() {
  useEffect(() => {
    const now = Date.now();
    if (lastLogged.href === window.location.href && now - lastLogged.at < 2000) return;
    lastLogged = { href: window.location.href, at: now };
    track("not_found", { referrer: document.referrer.slice(0, 300) || null });
  }, []);
  return null;
}
