/**
 * POST /api/sv: the browser's usage events. The DB write is mocked; these
 * tests cover what the endpoint accepts, refuses and passes on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { insertEvents } = vi.hoisted(() => ({ insertEvents: vi.fn() }));

vi.mock("@/src/lib/analytics/record", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/src/lib/analytics/record")>();
  return {
    ...actual,
    insertEvents,
    runAfterResponse: (task: () => Promise<void>) => void task(),
  };
});

import { POST } from "@/src/app/api/sv/route";

let ipCounter = 0;

function request(
  body: unknown,
  opts: { origin?: string; site?: string; ip?: string; raw?: string } = {}
): NextRequest {
  ipCounter += 1;
  const headers = new Headers({
    host: "localhost:3000",
    "content-type": "text/plain",
    "x-forwarded-for": opts.ip ?? `198.51.100.${ipCounter}`,
  });
  if (opts.origin !== undefined) headers.set("origin", opts.origin);
  if (opts.site !== undefined) headers.set("sec-fetch-site", opts.site);
  return new NextRequest("http://localhost:3000/api/sv", {
    method: "POST",
    headers,
    body: opts.raw ?? JSON.stringify(body),
  });
}

const view = { t: "page_view", p: "/ask", w: "view-0001", d: { first: true } };

describe("POST /api/sv", () => {
  beforeEach(() => {
    insertEvents.mockReset();
  });

  it("accepts known events and passes the browser's ids on", async () => {
    const res = await POST(
      request(
        { v: "visitor-0001", s: "session-0001", e: [view] },
        { origin: "http://localhost:3000", site: "same-origin" }
      )
    );
    expect(res.status).toBe(204);
    expect(insertEvents).toHaveBeenCalledTimes(1);
    const [rows, ctx] = insertEvents.mock.calls[0];
    expect(rows).toEqual([
      {
        source: "client",
        type: "page_view",
        path: "/ask",
        viewId: "view-0001",
        ref: null,
        referrerHost: null,
        detail: { first: true },
      },
    ]);
    expect(ctx).toMatchObject({ visitorId: "visitor-0001", sessionId: "session-0001" });
  });

  it("drops unknown event types and writes nothing when none are left", async () => {
    const res = await POST(request({ e: [{ t: "ask_question", p: "/ask" }, { t: "anything" }] }));
    expect(res.status).toBe(204);
    expect(insertEvents).not.toHaveBeenCalled();
  });

  it("refuses other sites", async () => {
    expect((await POST(request({ e: [view] }, { origin: "https://evil.example" }))).status).toBe(
      403
    );
    expect((await POST(request({ e: [view] }, { site: "cross-site" }))).status).toBe(403);
    expect(insertEvents).not.toHaveBeenCalled();
  });

  it("refuses oversized and malformed bodies", async () => {
    expect((await POST(request(null, { raw: "x".repeat(16_001) }))).status).toBe(413);
    expect((await POST(request(null, { raw: "{not json" }))).status).toBe(400);
    expect((await POST(request([view]))).status).toBe(400);
  });

  it("keeps at most 25 events from one request", async () => {
    await POST(request({ e: Array.from({ length: 40 }, () => view) }));
    expect(insertEvents.mock.calls[0][0]).toHaveLength(25);
  });

  it("limits one browser to 150 events a minute", async () => {
    const batch = { e: Array.from({ length: 25 }, () => view) };
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      statuses.push((await POST(request(batch, { ip: "192.0.2.77" }))).status);
    }
    expect(statuses).toEqual([204, 204, 204, 204, 204, 204, 429]);
  });

  it("lets many readers share one address, up to 1,500 events a minute", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      const visitor = `visitor-${String(i).padStart(4, "0")}`;
      const batch = { v: visitor, e: Array.from({ length: 25 }, () => view) };
      statuses.push((await POST(request(batch, { ip: "192.0.2.88" }))).status);
    }
    expect(statuses.slice(0, 60).every((status) => status === 204)).toBe(true);
    expect(statuses[60]).toBe(429);
  });

  it("drops paths that are not site paths", async () => {
    await POST(request({ e: [{ ...view, p: "https://elsewhere.example/x" }] }));
    expect(insertEvents.mock.calls[0][0][0].path).toBeNull();
  });
});
