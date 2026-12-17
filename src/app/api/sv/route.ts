import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isClientEventType, isTrackingId } from "@/src/lib/analytics/events";
import {
  contextFromHeaders,
  insertEvents,
  runAfterResponse,
  type EventRow,
} from "@/src/lib/analytics/record";
import { getClientIp } from "@/src/lib/rate-limit";

// Receives the browser's usage events (src/lib/analytics/client.ts). The
// name is deliberately plain so ad blockers' "analytics"/"track" rules leave
// it alone. Bounded without the DB rate limiter, which would store the IP.

const MAX_BODY_CHARS = 16_000;
const MAX_EVENTS = 25;
const WINDOW_MS = 60_000;
// Per browser, and per address: a campus network puts many readers behind one IP.
const EVENTS_PER_BROWSER = 150;
const EVENTS_PER_ADDRESS = 1_500;
const MAX_BUCKETS = 5_000;

// Per-instance and in memory only: the key is a hash, nothing is persisted.
const buckets = new Map<string, { count: number; resetAt: number }>();

function hit(key: string, events: number, limit: number, now: number): boolean {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: events, resetAt: now + WINDOW_MS });
    return events > limit;
  }
  bucket.count += events;
  return bucket.count > limit;
}

function overLimit(request: NextRequest, events: number, visitor: string): boolean {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) {
    for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }
  const ip = getClientIp(request);
  const address = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  const browser = createHash("sha256").update(`${ip}|${visitor}`).digest("hex").slice(0, 16);
  const overAddress = hit(`a:${address}`, events, EVENTS_PER_ADDRESS, now);
  const overBrowser = hit(`b:${browser}`, events, EVENTS_PER_BROWSER, now);
  return overAddress || overBrowser;
}

function sameOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403 });
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return new NextResponse(null, { status: 413 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    body = parsed as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  const events = Array.isArray(body.e) ? body.e.slice(0, MAX_EVENTS) : [];
  const rows: EventRow[] = [];
  for (const item of events) {
    if (!item || typeof item !== "object") continue;
    const event = item as Record<string, unknown>;
    if (!isClientEventType(event.t)) continue;
    const path = text(event.p, 300);
    rows.push({
      source: "client",
      type: event.t,
      path: path?.startsWith("/") ? path : null,
      viewId: isTrackingId(event.w) ? event.w : null,
      ref: text(event.r, 120),
      referrerHost: text(event.rh, 120),
      detail: event.d as EventRow["detail"],
    });
  }
  if (rows.length === 0) return new NextResponse(null, { status: 204 });
  const visitor = isTrackingId(body.v) ? body.v : "";
  if (overLimit(request, rows.length, visitor)) return new NextResponse(null, { status: 429 });

  // sendBeacon can't set headers, so the browser's ids ride in the body.
  const ctx = contextFromHeaders(request.headers);
  if (isTrackingId(body.v)) ctx.visitorId = body.v;
  if (isTrackingId(body.s)) ctx.sessionId = body.s;
  if (body.a === true) ctx.automated = true;

  runAfterResponse(() => insertEvents(rows, ctx));
  return new NextResponse(null, { status: 204 });
}
