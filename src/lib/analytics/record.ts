import "server-only";
import { after, userAgent } from "next/server";
import { runWithDbTimeout } from "@/src/lib/db-timeout";
import { createSql } from "@/src/lib/sql";
import { TRACKING_HEADERS, isTrackingId, type EventDetail, type ServerEventType } from "./events";

// Writes site_events rows. Every failure is swallowed: analytics must never
// break a page or an answer, and the table may not exist yet (CI's frozen
// database, or a deploy that lands before its migration).

const INSERT_TIMEOUT_MS = 4000;
const MAX_DETAIL_KEYS = 24;
const MAX_STRING = 2000;

/** What the request itself says about the visitor. Never the IP address. */
export interface RequestContext {
  scope: string;
  host: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  device: string;
  os: string | null;
  browser: string | null;
  isBot: boolean;
  automated: boolean;
  notrack: boolean;
  visitorId: string | null;
  sessionId: string | null;
}

export interface EventRow {
  source: "client" | "server";
  type: string;
  path?: string | null;
  viewId?: string | null;
  ref?: string | null;
  referrerHost?: string | null;
  automated?: boolean;
  detail?: EventDetail;
}

const AUTOMATION_UA = /HeadlessChrome|Lighthouse|PageSpeed|GTmetrix|Playwright|Puppeteer/i;

/** Same split as the AI spend ledger: Vercel's environment, else "local". */
function deploymentScope(): string {
  const env = process.env.VERCEL_ENV;
  return env === "production" || env === "preview" || env === "development" ? env : "local";
}

function clip(value: string | null | undefined, max = 300): string | null {
  if (!value) return null;
  return value.length > max ? value.slice(0, max) : value;
}

function geoHeader(headers: Headers, name: string): string | null {
  const raw = headers.get(name);
  if (!raw) return null;
  try {
    return clip(decodeURIComponent(raw), 80);
  } catch {
    return clip(raw, 80);
  }
}

export function contextFromHeaders(headers: Headers): RequestContext {
  const ua = userAgent({ headers });
  const uaString = headers.get("user-agent") ?? "";
  const visitor = headers.get(TRACKING_HEADERS.visitor);
  const session = headers.get(TRACKING_HEADERS.session);
  return {
    scope: deploymentScope(),
    host: clip(headers.get("host"), 120),
    country: geoHeader(headers, "x-vercel-ip-country"),
    region: geoHeader(headers, "x-vercel-ip-country-region"),
    city: geoHeader(headers, "x-vercel-ip-city"),
    device: ua.device.type ?? "desktop",
    os: clip(ua.os.name, 40),
    browser: clip(ua.browser.name, 40),
    isBot: ua.isBot,
    automated: headers.get(TRACKING_HEADERS.automation) === "1" || AUTOMATION_UA.test(uaString),
    notrack: headers.get(TRACKING_HEADERS.notrack) === "1",
    visitorId: isTrackingId(visitor) ? visitor : null,
    sessionId: isTrackingId(session) ? session : null,
  };
}

/** Keeps flat string/number/boolean/null values, trimmed to a sane size. */
export function cleanDetail(detail: unknown): EventDetail {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return {};
  const out: EventDetail = {};
  let kept = 0;
  for (const [key, value] of Object.entries(detail as Record<string, unknown>)) {
    if (kept >= MAX_DETAIL_KEYS || key.length > 40) continue;
    if (typeof value === "string") out[key] = clip(value, MAX_STRING);
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean" || value === null) out[key] = value;
    else continue;
    kept += 1;
  }
  return out;
}

/** One statement for a whole batch: $1 is a JSON array of buildRecords() rows. */
export const INSERT_EVENTS_SQL = `INSERT INTO site_events
     (scope, source, type, automated, is_bot, path, host, visitor_id, session_id,
      view_id, ref, referrer_host, country, region, city, device, os, browser, detail)
   SELECT scope, source, type, automated, is_bot, path, host, visitor_id, session_id,
          view_id, ref, referrer_host, country, region, city, device, os, browser,
          coalesce(detail, '{}'::jsonb)
     FROM jsonb_to_recordset($1::jsonb) AS x(
          scope text, source text, type text, automated boolean, is_bot boolean,
          path text, host text, visitor_id text, session_id text, view_id text,
          ref text, referrer_host text, country text, region text, city text,
          device text, os text, browser text, detail jsonb)`;

/** The rows as the INSERT reads them: request context merged in, values trimmed. */
export function buildRecords(rows: EventRow[], ctx: RequestContext) {
  return rows.map((row) => ({
    scope: ctx.scope,
    source: row.source,
    type: row.type,
    automated: ctx.automated || Boolean(row.automated),
    is_bot: ctx.isBot,
    path: clip(row.path),
    host: ctx.host,
    visitor_id: ctx.visitorId,
    session_id: ctx.sessionId,
    view_id: isTrackingId(row.viewId) ? row.viewId : null,
    ref: clip(row.ref, 120),
    referrer_host: clip(row.referrerHost, 120),
    country: ctx.country,
    region: ctx.region,
    city: ctx.city,
    device: ctx.device,
    os: ctx.os,
    browser: ctx.browser,
    detail: cleanDetail(row.detail),
  }));
}

let sql: ReturnType<typeof createSql> | null = null;
let missingTableWarned = false;

export async function insertEvents(rows: EventRow[], ctx: RequestContext): Promise<void> {
  if (rows.length === 0 || ctx.notrack) return;
  const url = process.env.DATABASE_URL;
  if (!url) return;
  const records = buildRecords(rows, ctx);
  try {
    await runWithDbTimeout(
      "insertSiteEvents",
      async (signal) => {
        sql ??= createSql(url);
        await sql.query(INSERT_EVENTS_SQL, [JSON.stringify(records)], {
          fetchOptions: { signal },
        });
      },
      INSERT_TIMEOUT_MS
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/site_events/.test(message) && /does not exist/.test(message)) {
      if (!missingTableWarned) console.warn("[site-events] table missing; run npm run db:migrate");
      missingTableWarned = true;
      return;
    }
    console.warn(`[site-events] insert failed: ${message}`);
  }
}

/** Runs after the response is sent; falls back to fire-and-forget outside a request. */
export function runAfterResponse(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}

/** The page that made an API call, from its Referer header. */
function callingPagePath(headers: Headers): string | null {
  const referer = headers.get("referer");
  if (!referer) return null;
  try {
    return new URL(referer).pathname;
  } catch {
    return null;
  }
}

/** Logs a server-side event (a question asked, a search) for this request. */
export function trackServerEvent(
  request: Request,
  type: ServerEventType,
  detail: EventDetail
): void {
  const ctx = contextFromHeaders(request.headers);
  if (ctx.notrack) return;
  const row: EventRow = { source: "server", type, path: callingPagePath(request.headers), detail };
  runAfterResponse(() => insertEvents([row], ctx));
}
