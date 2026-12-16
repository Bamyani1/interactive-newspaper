import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { AskLanding } from "@/features/ask-archive/components/AskLanding";
import { pickDailyQuestion } from "@/features/ask-archive/data/question-pool";

describe("AskLanding", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the hero and a one-sentence lede with the verification note", () => {
    render(<AskLanding onPickQuestion={vi.fn()} />);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(/What did students say\?/);

    // One lede carries the archive's span and the standing verification
    // note: answers are generated over OCR'd historical text.
    const lede = document.querySelector(".ask-landing-lede");
    expect(lede?.textContent).toMatch(/The Transcript from 1950 to 2006\./);
    expect(lede?.textContent).toMatch(/Every answer cites its sources, so\s+you can check them\./);

    // The count is never hardcoded: without a measured corpus there is none.
    expect(screen.queryByText(/editions/)).not.toBeInTheDocument();
  });

  it("states the edition count the route measured", () => {
    render(
      <AskLanding onPickQuestion={() => {}} corpus={{ editionCount: 352, articleCount: 11_812 }} />
    );
    const lede = document.querySelector(".ask-landing-lede");
    expect(lede?.textContent).toContain("Search 352 editions of The Transcript");
  });

  it("does NOT render the demo card, dateline, or expired notice", () => {
    render(<AskLanding onPickQuestion={vi.fn()} />);

    // Regression guards — earlier iterations shipped these; v2.1 removed
    // the demo card + dateline + expired notice because they duplicated
    // scope, shouted over the H1, or cluttered the hero.
    expect(screen.queryByLabelText(/example of how an answer looks/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Example answer/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Research Desk · Vol\. LVI/)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/server memory for this conversation has aged out/i)
    ).not.toBeInTheDocument();
  });

  it("renders three daily suggestions and fires onPickQuestion on click", () => {
    const onPick = vi.fn();
    render(<AskLanding onPickQuestion={onPick} />);

    const list = screen.getByLabelText(/suggested questions, refreshed daily/i);
    const buttons = list.querySelectorAll<HTMLButtonElement>(".ask-landing-suggestion");
    expect(buttons).toHaveLength(3);

    // The homepage teaser's question of the day is excluded, so a
    // reader arriving from it is never offered the same prompt twice.
    const daily = pickDailyQuestion(new Date("2000-01-01T12:00:00.000Z"));
    buttons.forEach((btn) => {
      expect(btn.textContent).not.toContain(daily);
    });

    // Each row is the question alone, with no topic label above it.
    buttons.forEach((btn) => {
      expect(btn.querySelector(".ask-landing-suggestion-lens")).toBeNull();
      expect(btn.textContent).toMatch(/[?.]$/);
    });

    fireEvent.click(buttons[0]);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toEqual(expect.stringMatching(/.+\?|.+\./));
  });

  it("reveals the beta note and the maker's contact behind Read more", () => {
    render(<AskLanding onPickQuestion={vi.fn()} />);

    const toggle = screen.getByRole("button", { name: "Read more" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const note = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(note).not.toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Show less");
    expect(note).toBeVisible();
    expect(note?.textContent).toMatch(/Only the 1980s are complete so far/);
    expect(screen.getByRole("link", { name: "Mostafa Anwari" })).toHaveAttribute("href", "/about");
    expect(screen.getByRole("link", { name: "anwari.works@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:anwari.works@gmail.com"
    );
  });

  it("keeps suggestions visible but inert during session restoration", () => {
    const onPick = vi.fn();
    render(<AskLanding onPickQuestion={onPick} disabled />);

    const list = screen.getByLabelText(/suggested questions, refreshed daily/i);
    const suggestions = within(list).getAllByRole("button");
    expect(suggestions).toHaveLength(3);
    suggestions.forEach((suggestion) => {
      expect(suggestion).toBeDisabled();
      fireEvent.click(suggestion);
    });
    expect(onPick).not.toHaveBeenCalled();
    expect(document.querySelector(".ask-landing")).not.toHaveAttribute("data-animate");
  });
});
