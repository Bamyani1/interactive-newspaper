"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import type { Turn as TurnData, EmptyReason } from "../hooks/askReducer";
import { Turn } from "./Turn";
import { AskLanding } from "./AskLanding";

interface TranscriptProps {
  turns: TurnData[];
  isHydrating: boolean;
  expiredBanner: boolean;
  suggestionDate?: string;
  /** Real corpus size for the landing's stats line, counted server-side. */
  corpus?: { editionCount: number; articleCount: number };
  /**
   * Why the transcript is empty, when it is. It only ever adds a pill
   * above the landing — the landing itself renders for every empty state,
   * so no combination of flags can produce a blank scroller.
   */
  emptyReason: EmptyReason;
  onFollowUp: (question: string) => void;
  onRetry: (turnId: string) => void;
  onRegenerate?: (turnId: string) => void;
  onEditAndResend?: (turnId: string, question: string) => void;
  onFeedback?: (turnId: string, vote: "up" | "down") => void;
}

/** Keys that scroll a page up, when no text field has the focus. */
function isScrollUpKey(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, [contenteditable='true']")) return false;
  return (
    event.key === "ArrowUp" ||
    event.key === "PageUp" ||
    event.key === "Home" ||
    (event.key === " " && event.shiftKey)
  );
}

/** Where the scroller stands with the newest turn's top at its top. */
function lastTurnTop(el: HTMLElement): number | null {
  const lastTurn = el.querySelector<HTMLElement>(".ask-turn:last-of-type");
  if (!lastTurn) return null;
  return el.scrollTop + (lastTurn.getBoundingClientRect().top - el.getBoundingClientRect().top);
}

export const Transcript: React.FC<TranscriptProps> = ({
  turns,
  isHydrating,
  expiredBanner,
  suggestionDate,
  corpus,
  emptyReason,
  onFollowUp,
  onRetry,
  onRegenerate,
  onEditAndResend,
  onFeedback,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const prevTurnCountRef = useRef(turns.length);
  // The newest turn as of the last render, to see it restart or finish.
  const prevLastTurnRef = useRef<{ id?: string; status?: string }>({});

  // Whether we may still bring the newest question up to the top. Only
  // the reader ends it: a scroll up (reading back), a wheel turned up or
  // a touch drag. We only ever move the page down, so a move up is theirs,
  // unless it is the browser clamping a page that got shorter.
  const followRef = useRef(false);
  // Mirrors "the reader has scrolled away from the bottom" into state so
  // the return-to-latest button can render. `followRef` cannot: it is a
  // ref precisely so streaming ticks don't re-render on scroll.
  const [isAwayFromLatest, setIsAwayFromLatest] = useState(false);
  const FOLLOW_THRESHOLD_PX = 200;

  // Also run after each update and on resize: an answer growing below a
  // still page moves the bottom away without a scroll event.
  const checkAwayFromLatest = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsAwayFromLatest(distanceFromBottom > FOLLOW_THRESHOLD_PX);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let lastTop = el.scrollTop;
    const onScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      // Updated for programmatic scrolls too — the button has to
      // disappear when we jump the reader to the bottom ourselves.
      checkAwayFromLatest();
      // A move up that ends at the bottom is the browser clamping a page
      // that got shorter (follow-up chips removed, a turn reset), not the
      // reader scrolling back.
      const atBottom = distanceFromBottom <= 1;
      if (el.scrollTop < lastTop && !atBottom) followRef.current = false;
      lastTop = el.scrollTop;
    };
    // our next lift can cut a wheel or touch scroll short before it
    // moves the page, so the input itself counts; a tap is not a scroll
    const onReaderInput = (event: Event) => {
      if (!(event instanceof WheelEvent) || (event.deltaY < 0 && !event.ctrlKey)) {
        followRef.current = false;
      }
    };
    // the same for the keyboard and for a grab of the scrollbar
    const onKeyDown = (event: KeyboardEvent) => {
      if (isScrollUpKey(event)) followRef.current = false;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === el && event.offsetX >= el.clientWidth) followRef.current = false;
    };
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(checkAwayFromLatest);
    resizeObserver?.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onReaderInput, { passive: true });
    el.addEventListener("touchmove", onReaderInput, { passive: true });
    el.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      resizeObserver?.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onReaderInput);
      el.removeEventListener("touchmove", onReaderInput);
      el.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [checkAwayFromLatest]);

  const scrollToLatest = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    followRef.current = true;
    setIsAwayFromLatest(false);
  }, []);

  // When a new turn is added, anchor the viewport to the top of that
  // turn so the reader starts at the beginning of the answer. Until
  // there is enough below it to get there, keep lifting it as the answer
  // grows; never past it. The text then grows below a still page, so it
  // can be read as it arrives (it used to follow the stream down).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const isNewTurn = turns.length > prevTurnCountRef.current;
    prevTurnCountRef.current = turns.length;
    const lastTurn = turns[turns.length - 1];
    const prev = prevLastTurnRef.current;
    prevLastTurnRef.current = { id: lastTurn?.id, status: lastTurn?.status };
    const sameTurn = Boolean(lastTurn) && prev.id === lastTurn?.id;
    // Regenerate, edit-and-resend and retry reset the newest turn in place
    const restarted = sameTurn && lastTurn?.status === "streaming" && prev.status !== "streaming";
    // the sources and follow-ups arrive with the end of the answer
    const finished = sameTurn && prev.status === "streaming" && lastTurn?.status !== "streaming";
    if (isNewTurn || restarted) {
      followRef.current = true;
    } else if (!lastTurn || !followRef.current || (lastTurn.status !== "streaming" && !finished)) {
      return;
    }
    const next = lastTurnTop(el);
    // only ever down, toward the question
    if (next !== null && next - el.scrollTop > 1) el.scrollTop = next;
  }, [turns]);

  useEffect(checkAwayFromLatest, [turns, checkAwayFromLatest]);

  const isEmpty = turns.length === 0;

  // What the single live region says: the progress of the current turn,
  // which nothing else announces, and its terminal state. Never the answer
  // text, which assistive tech would re-read on every streamed word, and
  // never anything a visible status element already announces — the
  // restoration line, the cleared pill and the expiry notice each carry
  // their own role, and the error row is a `role="alert"`.
  const lastTurn = turns[turns.length - 1];
  const liveStatus = (() => {
    if (!lastTurn) return "";
    switch (lastTurn.status) {
      case "streaming":
        return lastTurn.stage ?? "Working on your question.";
      case "stopped":
        return "Answer stopped.";
      case "error":
        return "";
      default:
        return "Answer ready.";
    }
  })();

  return (
    <div
      ref={containerRef}
      className="ask-transcript"
      role="region"
      aria-label="Conversation transcript"
      aria-busy={isHydrating}
    >
      {/*
        One polite live region for progress and status, and nothing else.
        The scroller used to be a `role="log"`, which makes assistive tech
        announce every descendant as it changes: the landing suggestions
        on arrival, then each turn, then each streamed word. Announcing
        the stage instead is the useful half.
      */}
      <p className="sr-only" aria-live="polite">
        {liveStatus}
      </p>

      {/* The landing supplies the page's h1 while the transcript is empty.
          Once turns replace it the document had no h1 at all, so this
          stands in — exactly one, either way. */}
      {isEmpty ? null : <h1 className="sr-only">Ask the Archive</h1>}

      {expiredBanner ? (
        <div className="ask-expired-banner" role="status">
          <span className="ask-expired-banner-label">Notice</span>
          <span>
            {" "}
            — Server memory for this conversation has aged out. Follow-ups start fresh context.
          </span>
        </div>
      ) : null}

      {/*
        Every empty state renders the landing, so there is always
        something to click. Above it: the restoration line while a saved
        session is being checked, or the cleared pill after Clear all.
        The two used to be exclusive branches, and the combination of an
        expiry notice with a cleared transcript matched neither — that
        state rendered an entirely blank scroller.
      */}
      {isEmpty ? (
        <>
          {isHydrating ? (
            <p className="ask-hydrating-indicator" role="status" aria-live="polite">
              Checking for a saved conversation…
            </p>
          ) : null}
          {emptyReason === "cleared" ? (
            <p className="ask-cleared-indicator" role="status" aria-live="polite">
              All threads cleared — ask a new question below.
            </p>
          ) : null}
          <AskLanding
            onPickQuestion={onFollowUp}
            disabled={isHydrating}
            suggestionDate={suggestionDate}
            corpus={corpus}
          />
        </>
      ) : null}

      {turns.map((turn, i) => (
        <Turn
          key={turn.id}
          turn={turn}
          isLatest={i === turns.length - 1}
          onFollowUp={onFollowUp}
          onRetry={onRetry}
          onRegenerate={onRegenerate}
          onEditAndResend={onEditAndResend}
          onFeedback={onFeedback}
        />
      ))}

      {/*
        Sticky, and last in the scroller so it pins to the bottom edge.
        A reader who scrolls up to re-read an earlier answer loses the
        stream and previously had to drag all the way back down.
      */}
      {!isEmpty && isAwayFromLatest ? (
        <div className="ask-scroll-to-latest-slot">
          <button
            type="button"
            className="ask-scroll-to-latest"
            onClick={scrollToLatest}
            aria-label="Scroll to the latest answer"
            title="Scroll to the latest answer"
          >
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
};
