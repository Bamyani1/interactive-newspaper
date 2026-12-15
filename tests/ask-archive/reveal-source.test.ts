import { describe, it, expect, vi, beforeEach } from "vitest";
import { revealSource } from "@/features/ask-archive/lib/reveal-source";

// Two turns, each with a collapsed source list.
function turn(id: string) {
  const el = document.createElement("article");
  el.className = "ask-turn";
  el.innerHTML = `<a class="cite" href="#ask-source-${id}-2">[2]</a>
    <button class="ask-source-toggle" aria-expanded="false"></button>`;
  document.body.append(el);
  const toggle = el.querySelector("button")!;
  const clicked = vi.fn();
  toggle.addEventListener("click", clicked);
  return { el, link: el.querySelector("a")!, clicked };
}

beforeEach(() => {
  document.body.innerHTML = "";
  Element.prototype.scrollIntoView = vi.fn();
});

describe("revealSource", () => {
  it("opens only the clicked turn's collapsed sources", () => {
    const first = turn("t1");
    const second = turn("t2");
    revealSource(first.link, 2);
    expect(first.clicked).toHaveBeenCalledTimes(1);
    expect(second.clicked).not.toHaveBeenCalled();
  });

  it("flashes the numbered card in the same turn, not another turn's", () => {
    const first = turn("t1");
    const second = turn("t2");
    for (const [t, id] of [
      [first, "t1"],
      [second, "t2"],
    ] as const) {
      t.el.insertAdjacentHTML(
        "beforeend",
        `<article class="ask-source-card" id="ask-source-${id}-2"></article>`
      );
    }
    revealSource(second.link, 2);
    expect(document.getElementById("ask-source-t2-2")?.getAttribute("data-highlighted")).toBe(
      "true"
    );
    expect(document.getElementById("ask-source-t1-2")?.hasAttribute("data-highlighted")).toBe(
      false
    );
    expect(second.clicked).not.toHaveBeenCalled();
  });
});
