/**
 * The browser half of the usage log: what a page visit sends to /api/sv.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Client = typeof import("@/src/lib/analytics/client");
interface Sent {
  t: string;
  p: string;
  w: string | null;
  d?: Record<string, unknown>;
}

const fetchMock = vi.fn((_url: string, _init: { body: Blob }) => Promise.resolve(new Response()));
let client: Client;

async function freshPage(path: string): Promise<Client> {
  window.history.replaceState(null, "", path);
  vi.resetModules();
  return import("@/src/lib/analytics/client");
}

// jsdom's Blob has no text()
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

async function sent(): Promise<Sent[]> {
  client.flush();
  const bodies = await Promise.all(fetchMock.mock.calls.map(([, init]) => readBlob(init.body)));
  return bodies.flatMap((body) => (JSON.parse(body) as { e: Sent[] }).e);
}

beforeEach(async () => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  client = await freshPage("/");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("analytics client", () => {
  it("counts one view when the same page is started twice", async () => {
    client.startView();
    client.startView();
    const events = await sent();
    expect(events.map((e) => e.t)).toEqual(["page_view"]);
    expect(events[0].d).toMatchObject({ first: true });
  });

  it("marks only the visit's landing page as first, across page loads", async () => {
    client.startView();
    window.history.pushState(null, "", "/map");
    client.startView();
    let events = await sent();
    expect(events.map((e) => [e.t, e.p, e.d?.first])).toEqual([
      ["page_view", "/", true],
      ["page_leave", "/", undefined],
      ["page_view", "/map", false],
    ]);

    fetchMock.mockClear();
    client = await freshPage("/about");
    client.startView();
    events = await sent();
    expect(events[0]).toMatchObject({ t: "page_view", p: "/about", d: { first: false } });
  });

  it("ties events on a page to that page's view", async () => {
    client.startView();
    client.track("ask_copy");
    const [view, copy] = await sent();
    expect(copy).toMatchObject({ t: "ask_copy", p: "/" });
    expect(copy.w).toBe(view.w);
  });

  it("sends a hidden tab's time once, and not again when nothing changed", async () => {
    client.startView();
    client.checkpointView();
    client.checkpointView();
    client.endView();
    const leaves = (await sent()).filter((e) => e.t === "page_leave");
    expect(leaves).toHaveLength(1);
    expect(leaves[0].d).toEqual({ seconds: 0, scrollPct: 0 });
  });

  it("keeps the ref and drops notrack from the logged query", async () => {
    client = await freshPage("/?ref=owu-email&utm_campaign=winter");
    client.startView();
    const [view] = await sent();
    expect(view).toMatchObject({
      t: "page_view",
      d: { query: "ref=owu-email&utm_campaign=winter", utm_campaign: "winter" },
    });
  });

  it("sends nothing from a browser that opted out with ?notrack=1", async () => {
    client = await freshPage("/?notrack=1");
    client.startView();
    client.track("ask_copy");
    client.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("transcript-notrack")).toBe("1");

    client = await freshPage("/about");
    expect(client.trackingDisabled()).toBe(true);
    client = await freshPage("/?notrack=0");
    expect(client.trackingDisabled()).toBe(false);
  });

  it("swallows a fetch that throws instead of rejecting", () => {
    fetchMock.mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    client.track("ask_copy");
    expect(() => client.flush()).not.toThrow();
  });
});
