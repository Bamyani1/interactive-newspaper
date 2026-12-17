/** @vitest-environment node */
/**
 * The site_events log: what the server keeps from a request, and that the
 * batch INSERT writes those rows into the migrated table.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  INSERT_EVENTS_SQL,
  buildRecords,
  cleanDetail,
  contextFromHeaders,
} from "@/src/lib/analytics/record";
import { runMigrations } from "../../scripts/db/lib/migration-runner";
import { MIGRATIONS_DIR, createTestDb, type TestDb } from "../db/helpers/pglite";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

function headers(extra: Record<string, string> = {}): Headers {
  return new Headers({
    host: "transcript.anwari.dev",
    "user-agent": IPHONE_UA,
    "x-forwarded-for": "203.0.113.9",
    "x-vercel-ip-country": "US",
    "x-vercel-ip-country-region": "OH",
    "x-vercel-ip-city": "Delaware%20City",
    ...extra,
  });
}

describe("contextFromHeaders", () => {
  it("keeps place and device but never the IP", () => {
    const ctx = contextFromHeaders(headers());
    expect(ctx).toMatchObject({
      scope: "local",
      host: "transcript.anwari.dev",
      country: "US",
      region: "OH",
      city: "Delaware City",
      device: "mobile",
      os: "iOS",
      browser: "Mobile Safari",
      isBot: false,
      automated: false,
      notrack: false,
    });
    expect(JSON.stringify(ctx)).not.toContain("203.0.113.9");
  });

  it("flags our own scripts and headless browsers as automated", () => {
    expect(contextFromHeaders(headers({ "x-transcript-automation": "1" })).automated).toBe(true);
    expect(
      contextFromHeaders(headers({ "user-agent": "Mozilla/5.0 HeadlessChrome/140.0" })).automated
    ).toBe(true);
  });

  it("takes only well-formed visitor and session ids", () => {
    const good = contextFromHeaders(
      headers({ "x-transcript-visitor": "v-1234abcd", "x-transcript-session": "s-9876zyxw" })
    );
    expect(good.visitorId).toBe("v-1234abcd");
    expect(good.sessionId).toBe("s-9876zyxw");
    const bad = contextFromHeaders(headers({ "x-transcript-visitor": "<script>" }));
    expect(bad.visitorId).toBeNull();
  });

  it("honours the notrack header", () => {
    expect(contextFromHeaders(headers({ "x-transcript-notrack": "1" })).notrack).toBe(true);
  });
});

describe("cleanDetail", () => {
  it("keeps flat values and drops nested ones", () => {
    expect(
      cleanDetail({ q: "football", n: 3, ok: true, none: null, nested: { a: 1 }, list: [1] })
    ).toEqual({ q: "football", n: 3, ok: true, none: null });
  });

  it("caps long strings, key count and odd numbers", () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
    expect(Object.keys(cleanDetail(many))).toHaveLength(24);
    expect((cleanDetail({ s: "x".repeat(5000) }).s as string).length).toBe(2000);
    expect(cleanDetail({ n: Number.NaN, inf: Infinity })).toEqual({});
  });

  it("returns an empty object for non-objects", () => {
    expect(cleanDetail("text")).toEqual({});
    expect(cleanDetail([1, 2])).toEqual({});
    expect(cleanDetail(undefined)).toEqual({});
  });
});

describe("INSERT_EVENTS_SQL", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
    await runMigrations(db.executor, { dir: MIGRATIONS_DIR });
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  it("writes a batch of rows with the request's context", async () => {
    const ctx = contextFromHeaders(headers({ "x-transcript-visitor": "visitor-0001" }));
    const records = buildRecords(
      [
        { source: "client", type: "page_view", path: "/map", viewId: "view-0001", ref: "owu" },
        {
          source: "server",
          type: "ask_question",
          detail: { question: "Who won in 1988?", outcome: "answered", ms: 9100 },
        },
      ],
      ctx
    );
    await db.pg.query(INSERT_EVENTS_SQL, [JSON.stringify(records)]);

    const { rows } = await db.pg.query<Record<string, unknown>>(
      "SELECT scope, source, type, path, host, visitor_id, view_id, ref, city, device, detail FROM site_events ORDER BY id"
    );
    expect(rows).toEqual([
      {
        scope: "local",
        source: "client",
        type: "page_view",
        path: "/map",
        host: "transcript.anwari.dev",
        visitor_id: "visitor-0001",
        view_id: "view-0001",
        ref: "owu",
        city: "Delaware City",
        device: "mobile",
        detail: {},
      },
      {
        scope: "local",
        source: "server",
        type: "ask_question",
        path: null,
        host: "transcript.anwari.dev",
        visitor_id: "visitor-0001",
        view_id: null,
        ref: null,
        city: "Delaware City",
        device: "mobile",
        detail: { question: "Who won in 1988?", outcome: "answered", ms: 9100 },
      },
    ]);
  });

  it("refuses a scope outside the four environments", async () => {
    const ctx = { ...contextFromHeaders(headers()), scope: "staging" };
    const records = buildRecords([{ source: "client", type: "page_view" }], ctx);
    await expect(db.pg.query(INSERT_EVENTS_SQL, [JSON.stringify(records)])).rejects.toThrow();
  });
});
