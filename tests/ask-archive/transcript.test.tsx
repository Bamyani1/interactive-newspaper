import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Transcript } from "@/features/ask-archive/components/Transcript";

// `SourceReader` (a descendant via Turn → SourceList → SourceReader)
// touches next/navigation's useRouter. We're mounting Transcript with
// turns=[] so nothing should reach the router, but the import graph
// still evaluates the hook call paths — mock to keep tests honest.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe("Transcript — empty-state indicators", () => {
  const noop = () => {};

  it("shows restoration status without replacing the meaningful empty state", () => {
    render(
      <Transcript
        turns={[]}
        isHydrating={true}
        expiredBanner={false}
        emptyReason={null}
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    expect(screen.getByText(/checking for a saved conversation/i)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /what did students say/i,
      })
    ).toBeInTheDocument();
    screen.getAllByRole("button").forEach((button) => expect(button).toBeDisabled());
    expect(screen.queryByText(/all threads cleared/i)).not.toBeInTheDocument();
  });

  it("shows the 'All threads cleared' pill above the landing, not instead of it", () => {
    render(
      <Transcript
        turns={[]}
        isHydrating={false}
        expiredBanner={false}
        emptyReason="cleared"
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    expect(screen.getByText(/all threads cleared/i)).toBeInTheDocument();
    // The landing renders under it. Clearing used to leave a bare pill in
    // an otherwise empty scroller, with nothing to click and no way to see
    // what the archive could answer.
    expect(
      screen.getByRole("heading", { level: 1, name: /what did students say/i })
    ).toBeInTheDocument();
  });

  it("renders the AskLanding suggestions/lede/stats inline when emptyReason='new'", () => {
    render(
      <Transcript
        turns={[]}
        isHydrating={false}
        expiredBanner={false}
        emptyReason="new"
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    // The inline landing content is present — H1, lede, stats.
    expect(
      screen.getByRole("heading", { level: 1, name: /what did students say/i })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/suggested questions, refreshed daily/i)).toBeInTheDocument();
    // Cleared pill must NOT double up.
    expect(screen.queryByText(/all threads cleared/i)).not.toBeInTheDocument();
  });

  it("shows both notices, and the landing, when a cleared transcript has also aged out", () => {
    render(
      <Transcript
        turns={[]}
        isHydrating={false}
        expiredBanner={true}
        emptyReason="cleared"
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    // This combination used to match no branch at all: the pill was
    // suppressed by the banner and the landing was suppressed by the
    // cleared reason, so the reader got an entirely blank scroller.
    expect(screen.getByText(/all threads cleared/i)).toBeInTheDocument();
    expect(
      screen.getByText(/server memory for this conversation has aged out/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: /what did students say/i })
    ).toBeInTheDocument();
  });

  it("offers a way back to the latest answer once the reader scrolls away", () => {
    const turn = {
      id: "t-1",
      question: "Q",
      answer: "A long answer.",
      status: "done" as const,
      sourceArticles: [],
      citations: [],
      meta: null,
      confidence: "high" as const,
      requestId: "",
      mode: "text" as const,
      createdAt: 0,
    };
    const { container } = render(
      <Transcript
        turns={[turn]}
        isHydrating={false}
        expiredBanner={false}
        emptyReason={null}
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    const scroller = container.querySelector<HTMLElement>(".ask-transcript");
    expect(scroller).not.toBeNull();
    // Nothing to return to while the reader is already at the bottom.
    expect(
      screen.queryByRole("button", { name: /scroll to the latest answer/i })
    ).not.toBeInTheDocument();

    // jsdom reports zero for every scroll metric, so the distance from the
    // bottom has to be staged before the scroll event fires.
    Object.defineProperty(scroller, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 500, configurable: true });
    (scroller as HTMLElement).scrollTop = 0;
    fireEvent.scroll(scroller as HTMLElement);

    expect(screen.getByRole("button", { name: /scroll to the latest answer/i })).toBeInTheDocument();
  });

  it("keeps the inline landing mounted while hydrating", () => {
    render(
      <Transcript
        turns={[]}
        isHydrating={true}
        expiredBanner={false}
        emptyReason="new"
        onFollowUp={noop}
        onRetry={noop}
      />
    );
    expect(screen.queryByText(/all threads cleared/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /what did students say/i,
      })
    ).toBeInTheDocument();
  });
});

describe("Transcript — while an answer streams", () => {
  afterEach(() => {
  });
  const noop = () => {};
  const turn = (id: string, status: "done" | "streaming" | "stopped", answer: string) => ({
    id,
    question: "Q",
    answer,
    status,
    sourceArticles: [],
    citations: [],
    meta: null,
    confidence: "high" as const,
    requestId: "",
    mode: "text" as const,
    createdAt: 0,
  });

  // jsdom has no layout: the scroller is 500px tall, the first turn 600px,
  // and `height` is how far the content reaches. Moving the scroller fires
  // a scroll event, as a browser does.
  function stage(scroller: HTMLElement) {
    const layout = { height: 600, top: 0 };
    Object.defineProperty(scroller, "clientHeight", { value: 500, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", {
      get: () => layout.height,
      configurable: true,
    });
    Object.defineProperty(scroller, "scrollTop", {
      get: () => layout.top,
      set: (value: number) => {
        const next = Math.max(0, Math.min(value, layout.height - 500));
        if (next === layout.top) return;
        layout.top = next;
        scroller.dispatchEvent(new Event("scroll"));
      },
      configurable: true,
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      // the second turn starts where the first ends
      const at = this.matches(".ask-turn:last-of-type") && this.parentElement?.querySelectorAll(".ask-turn").length === 2 ? 600 : 0;
      return { top: this === scroller ? 0 : at - layout.top } as DOMRect;
    });
    return layout;
  }

  /** The content's new height; a browser pulls the scroll position in when it shrinks. */
  function resize(scroller: HTMLElement, layout: { height: number; top: number }, height: number) {
    layout.height = height;
    if (layout.top > height - 500) {
      layout.top = Math.max(0, height - 500);
      scroller.dispatchEvent(new Event("scroll"));
    }
  }

  function renderTranscript(turns: ReturnType<typeof turn>[]) {
    return (
      <Transcript
        turns={turns}
        isHydrating={false}
        expiredBanner={false}
        emptyReason={null}
        onFollowUp={noop}
        onRetry={noop}
      />
    );
  }

  it("brings the new question up to the top, then holds still as the answer grows", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    // not enough below the question yet to lift it all the way up
    expect(scroller.scrollTop).toBe(200);

    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(600);

    layout.height = 2400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A much longer answer")]));
    // the question stays at the top: the text grows below it, unmoving
    expect(scroller.scrollTop).toBe(600);
  });

  it("stops moving the moment the reader scrolls up", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    expect(scroller.scrollTop).toBe(200);

    // a small scroll up, to reread the last answer
    layout.top = 150;
    fireEvent.scroll(scroller);
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(150);
  });

  it("stops lifting when the reader turns the wheel up, before the page moves", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    fireEvent.wheel(scroller, { deltaY: -100 });
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(200);
  });

  it("keeps lifting when the page gets shorter under the reader", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    expect(scroller.scrollTop).toBe(200);

    // the last answer's follow-up chips go away: the browser clamps
    resize(scroller, layout, 650);
    expect(scroller.scrollTop).toBe(150);

    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(600);
  });

  it("lifts once more when the answer finishes and its sources arrive", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    expect(scroller.scrollTop).toBe(200);

    layout.height = 1300;
    rerender(renderTranscript([first, turn("t-2", "done", "A")]));
    expect(scroller.scrollTop).toBe(600);
  });

  it("lifts again when the newest answer is regenerated", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A long answer")]));
    rerender(renderTranscript([first, turn("t-2", "done", "A long answer")]));
    expect(scroller.scrollTop).toBe(600);

    // the reader scrolls up to the first answer, then presses Regenerate
    layout.top = 100;
    fireEvent.scroll(scroller);
    resize(scroller, layout, 700);
    rerender(renderTranscript([first, turn("t-2", "streaming", "")]));
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A new answer")]));
    expect(scroller.scrollTop).toBe(600);
  });

  it("treats a tap as a tap: only a touch drag stops the lift", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    fireEvent.touchStart(scroller);
    layout.height = 1000;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(500);

    fireEvent.touchMove(scroller);
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A much longer answer")]));
    expect(scroller.scrollTop).toBe(500);
  });
  it("stops lifting on a key that scrolls up, but not one typed in the question box", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);
    const box = document.body.appendChild(document.createElement("textarea"));

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    fireEvent.keyDown(box, { key: "ArrowUp" });
    layout.height = 1000;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(500);

    fireEvent.keyDown(document.body, { key: "PageUp" });
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A much longer answer")]));
    expect(scroller.scrollTop).toBe(500);
    box.remove();
  });

  it("stops lifting when the reader grabs the scrollbar", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);
    Object.defineProperty(scroller, "clientWidth", { value: 485, configurable: true });

    layout.height = 700;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    const grab = new MouseEvent("pointerdown", { bubbles: true });
    Object.defineProperty(grab, "offsetX", { value: 492 });
    scroller.dispatchEvent(grab);
    layout.height = 1400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A longer")]));
    expect(scroller.scrollTop).toBe(200);
  });

  it("offers the way down once the answer grows past the screen, with no scroll", () => {
    const first = turn("t-1", "done", "First answer.");
    const { container, rerender } = render(renderTranscript([first]));
    const scroller = container.querySelector<HTMLElement>(".ask-transcript")!;
    const layout = stage(scroller);

    layout.height = 1100;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A")]));
    expect(scroller.scrollTop).toBe(600);
    expect(screen.queryByRole("button", { name: /scroll to the latest answer/i })).toBeNull();

    // the text grows below the still question: no scroll event at all
    layout.height = 2400;
    rerender(renderTranscript([first, turn("t-2", "streaming", "A much longer answer")]));
    expect(scroller.scrollTop).toBe(600);
    expect(screen.getByRole("button", { name: /scroll to the latest answer/i })).toBeTruthy();
  });
});
