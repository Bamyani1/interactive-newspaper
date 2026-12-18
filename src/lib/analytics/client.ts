import { TRACKING_HEADERS, type ClientEventType, type EventDetail } from "./events";

// Browser side of the site_events log. Queues events and sends them in small
// batches to /api/sv, with sendBeacon when the page is going away. Visiting
// any page with ?notrack=1 turns it off for that browser (?notrack=0 undoes it).

const VISITOR_KEY = "transcript-visitor";
const SESSION_KEY = "transcript-session";
const NOTRACK_KEY = "transcript-notrack";
const ENDPOINT = "/api/sv";
const FLUSH_DELAY_MS = 2000;
const MAX_BATCH = 20;

interface QueuedEvent {
  t: ClientEventType;
  p: string;
  w: string | null;
  r?: string | null;
  rh?: string | null;
  d?: EventDetail;
}

interface CurrentView {
  id: string;
  path: string;
  visibleMs: number;
  visibleSince: number | null;
  maxScroll: number;
  // the last leave values queued, so an unchanged view isn't sent twice
  sent: string | null;
}

const queue: QueuedEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let view: CurrentView | null = null;
let disabledCache: boolean | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function stored(storage: Storage | undefined, key: string): string {
  try {
    const existing = storage?.getItem(key);
    if (existing) return existing;
    const created = newId();
    storage?.setItem(key, created);
    return created;
  } catch {
    return newId();
  }
}

/** True once per browser tab session: the visit's landing page. */
function startsSession(): boolean {
  try {
    if (window.sessionStorage.getItem(SESSION_KEY)) return false;
  } catch {
    return false;
  }
  stored(window.sessionStorage, SESSION_KEY);
  return true;
}

export function trackingDisabled(): boolean {
  if (!isBrowser()) return true;
  if (disabledCache !== null) return disabledCache;
  try {
    const flag = new URLSearchParams(window.location.search).get("notrack");
    if (flag === "1") window.localStorage.setItem(NOTRACK_KEY, "1");
    if (flag === "0") window.localStorage.removeItem(NOTRACK_KEY);
    disabledCache = window.localStorage.getItem(NOTRACK_KEY) === "1";
  } catch {
    disabledCache = false;
  }
  return disabledCache;
}

function automated(): boolean {
  return isBrowser() && navigator.webdriver === true;
}

/** Headers for the site's own Ask and search calls, so server events join up. */
export function trackingHeaders(): Record<string, string> {
  if (!isBrowser()) return {};
  if (trackingDisabled()) return { [TRACKING_HEADERS.notrack]: "1" };
  const headers: Record<string, string> = {
    [TRACKING_HEADERS.visitor]: stored(window.localStorage, VISITOR_KEY),
    [TRACKING_HEADERS.session]: stored(window.sessionStorage, SESSION_KEY),
  };
  if (automated()) headers[TRACKING_HEADERS.automation] = "1";
  return headers;
}

function send(events: QueuedEvent[], useBeacon: boolean): void {
  const body = JSON.stringify({
    v: stored(window.localStorage, VISITOR_KEY),
    s: stored(window.sessionStorage, SESSION_KEY),
    a: automated(),
    e: events,
  });
  // text/plain keeps sendBeacon a simple request (no CORS preflight).
  const blob = new Blob([body], { type: "text/plain" });
  if (
    useBeacon &&
    typeof navigator.sendBeacon === "function" &&
    navigator.sendBeacon(ENDPOINT, blob)
  ) {
    return;
  }
  try {
    void fetch(ENDPOINT, { method: "POST", body: blob, keepalive: true }).catch(() => {});
  } catch {
    // a wrapped or blocked fetch can throw instead of rejecting
  }
}

export function flush(useBeacon = false): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  while (queue.length > 0) send(queue.splice(0, MAX_BATCH), useBeacon);
}

function enqueue(event: QueuedEvent): void {
  queue.push(event);
  if (queue.length >= MAX_BATCH) flush();
  else flushTimer ??= setTimeout(() => flush(), FLUSH_DELAY_MS);
}

/** Records one action on the current page. Never throws. */
export function track(type: ClientEventType, detail?: EventDetail): void {
  if (trackingDisabled()) return;
  try {
    enqueue({ t: type, p: window.location.pathname, w: view?.id ?? null, d: detail });
  } catch {
    // analytics must never break the page
  }
}

function visibleTime(current: CurrentView): number {
  const running = current.visibleSince === null ? 0 : performance.now() - current.visibleSince;
  return Math.round(current.visibleMs + running);
}

/** Queues how long the view has been on screen and how far it scrolled, if that changed. */
function queueLeave(current: CurrentView): void {
  const seconds = Math.round(visibleTime(current) / 1000);
  const key = `${seconds}:${current.maxScroll}`;
  if (current.sent === key) return;
  current.sent = key;
  enqueue({
    t: "page_leave",
    p: current.path,
    w: current.id,
    d: { seconds, scrollPct: current.maxScroll },
  });
}

/** Ends the current page view with how long it was on screen and how far it scrolled. */
export function endView(useBeacon = false): void {
  if (!view || trackingDisabled()) return;
  const ended = view;
  view = null;
  queueLeave(ended);
  if (useBeacon) flush(true);
}

/**
 * The tab was hidden. A phone tab put away may never come back, so the time so
 * far goes now; the report keeps each view's largest leave.
 */
export function checkpointView(): void {
  if (trackingDisabled()) return;
  if (view) queueLeave(view);
  flush(true);
}

function externalReferrerHost(): string | null {
  try {
    if (!document.referrer) return null;
    const host = new URL(document.referrer).host;
    return host === window.location.host ? null : host;
  } catch {
    return null;
  }
}

/** Starts a page view; call on first load and on every client-side navigation. */
export function startView(options: { restored?: boolean } = {}): void {
  if (trackingDisabled()) return;
  // The same page again (React re-running the effect) is not a new view.
  if (view?.path === window.location.pathname && !options.restored) return;
  if (view) endView();
  const first = !options.restored && startsSession();
  const params = new URLSearchParams(window.location.search);
  params.delete("notrack");
  view = {
    id: newId(),
    path: window.location.pathname,
    visibleMs: 0,
    visibleSince: document.visibilityState === "visible" ? performance.now() : null,
    maxScroll: 0,
    sent: null,
  };
  const detail: EventDetail = {
    query: params.toString().slice(0, 300) || null,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: navigator.language || null,
    first,
  };
  if (options.restored) detail.restored = true;
  for (const key of ["utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const value = params.get(key);
    if (value) detail[key] = value.slice(0, 120);
  }
  enqueue({
    t: "page_view",
    p: view.path,
    w: view.id,
    r: params.get("ref") ?? params.get("utm_source"),
    rh: first ? externalReferrerHost() : null,
    d: detail,
  });
}

export function noteVisibility(): void {
  if (!view) return;
  if (document.visibilityState === "visible") {
    view.visibleSince ??= performance.now();
  } else if (view.visibleSince !== null) {
    view.visibleMs += performance.now() - view.visibleSince;
    view.visibleSince = null;
  }
}

/** Scroll depth across the window and the site's inner scrollers. */
export function noteScroll(target: EventTarget | null): void {
  if (!view) return;
  let pct: number;
  if (target instanceof Element && target !== document.documentElement) {
    if (target.scrollHeight <= target.clientHeight) return;
    pct = (target.scrollTop + target.clientHeight) / target.scrollHeight;
  } else {
    const height = document.documentElement.scrollHeight;
    if (height <= window.innerHeight) return;
    pct = (window.scrollY + window.innerHeight) / height;
  }
  view.maxScroll = Math.max(view.maxScroll, Math.min(100, Math.round(pct * 100)));
}

/** Link clicks anywhere, and any element marked data-track="name". */
export function noteClick(target: EventTarget | null): void {
  if (!(target instanceof Element)) return;
  const marked = target.closest<HTMLElement>("[data-track]");
  if (marked) {
    track("ui_click", {
      name: marked.dataset.track?.slice(0, 80) ?? null,
      label:
        (marked.innerText || marked.getAttribute("aria-label") || "").trim().slice(0, 80) || null,
    });
  }
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (!link) return;
  let href: string;
  let outbound: boolean;
  try {
    const url = new URL(link.href, window.location.href);
    outbound = url.host !== window.location.host;
    href = outbound || url.protocol === "mailto:" ? url.href : `${url.pathname}${url.search}`;
  } catch {
    return;
  }
  track("link_click", {
    href: href.slice(0, 300),
    text:
      (link.innerText || link.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80) || null,
    outbound,
  });
  // The page may unload before the timer fires.
  if (outbound) flush(true);
}
