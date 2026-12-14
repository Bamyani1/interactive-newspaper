import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { Timeline } from "@/features/campus-map/components/Timeline";
import type { MentionsFile } from "@/features/campus-map/lib/archive";

const mentions: MentionsFile = {
  generatedAt: null,
  editions: { "1950": 20, "1951": 1, "1960": 6 },
  places: {},
};

function setup(props: Partial<React.ComponentProps<typeof Timeline>> = {}) {
  const handlers = { onYear: vi.fn(), onPlaying: vi.fn(), onPick: vi.fn(), onClose: vi.fn() };
  render(
    <Timeline mentions={mentions} year="1951" playing={false} leaders={[]} {...handlers} {...props} />
  );
  return handlers;
}

describe("Timeline", () => {
  afterEach(() => vi.useRealTimers());

  it("says when it's still loading", () => {
    setup({ mentions: null });
    expect(screen.getByText("Counting the stories…")).toBeInTheDocument();
  });

  it("shows the year, how many issues survive, and moves by slider", () => {
    const h = setup();
    expect(screen.getByText("1951", { selector: "output" })).toBeInTheDocument();
    expect(screen.getByText(/1 issue from 1951 in the archive/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: "Year" }), { target: { value: "2" } });
    expect(h.onYear).toHaveBeenCalledWith("1960");
    expect(h.onPlaying).toHaveBeenCalledWith(false);
  });

  it("lists the places named most, and opens one", () => {
    const h = setup({ leaders: [{ id: "gray-chapel", name: "Gray Chapel", n: 34 }] });
    fireEvent.click(screen.getByRole("button", { name: /Gray Chapel/ }));
    expect(h.onPick).toHaveBeenCalledWith("gray-chapel");
  });

  it("plays a year at a time and stops at the last", () => {
    vi.useFakeTimers();
    const h = setup({ playing: true });
    act(() => vi.advanceTimersByTime(1700));
    expect(h.onYear).toHaveBeenCalledWith("1960");
    const last = setup({ playing: true, year: "1960" });
    expect(last.onPlaying).toHaveBeenCalledWith(false);
  });
});
