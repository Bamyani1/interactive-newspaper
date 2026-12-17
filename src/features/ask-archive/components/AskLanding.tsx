"use client";

import React, { useId, useMemo, useState } from "react";
import Link from "next/link";
import { pickDailyQuestion, pickSuggestions } from "../data/question-pool";
import { track } from "@/src/lib/analytics/client";

const INLINE_LINK = "WCAG 2.5.8 exempts a link set inline in a sentence of body copy.";

interface AskLandingProps {
  /** Fire the given question against the live /api/ask flow. */
  onPickQuestion: (question: string) => void;
  /** Keep suggestions visible but inert while a saved session restores. */
  disabled?: boolean;
  /** UTC date seed rendered by the route server component. */
  suggestionDate?: string;
  /**
   * Real corpus size, counted server-side. The landing used to hardcode
   * "351 editions · 11,705 articles", so every edition added to the archive
   * made this page quietly wrong with nobody to notice.
   */
  corpus?: { editionCount: number; articleCount: number };
}

export const AskLanding: React.FC<AskLandingProps> = ({
  onPickQuestion,
  disabled = false,
  suggestionDate = "2000-01-01",
  corpus,
}) => {
  // Exclude whatever the homepage teaser is pinning today so a reader
  // arriving from it isn't offered the same question twice.
  const suggestions = useMemo(() => {
    const date = new Date(`${suggestionDate}T12:00:00.000Z`);
    return pickSuggestions(date, pickDailyQuestion(date));
  }, [suggestionDate]);
  const [showMore, setShowMore] = useState(false);
  const moreId = useId();

  return (
    <div className="ask-landing">
      <div className="ask-landing-intro">
        <h1 className="ask-landing-title">What did students say?</h1>
        <p className="ask-landing-lede">
          Search{" "}
          {corpus ? `${corpus.editionCount.toLocaleString("en-US")} editions of ` : null}
          <cite>The Transcript</cite> from 1950 to 2006. Every answer cites its sources, so
          you can check them.{" "}
          <button
            type="button"
            className="ask-landing-more-toggle"
            aria-expanded={showMore}
            aria-controls={moreId}
            onClick={() => setShowMore((open) => !open)}
            disabled={disabled}
          >
            {showMore ? "Show less" : "Read more"}
          </button>
        </p>
        <div id={moreId} className="ask-landing-more" hidden={!showMore}>
          <p>
            Ask the Archive is a beta we are still testing. Only the 1980s are complete so far;
            other decades have gaps. For the fullest answers, ask about the 1980s.
          </p>
          <p>
            Built by{" "}
            <Link href="/about" data-audit-inline-text-link={INLINE_LINK}>
              Mostafa Anwari
            </Link>
            . Questions or feedback?{" "}
            <a href="mailto:anwari.works@gmail.com" data-audit-inline-text-link={INLINE_LINK}>
              anwari.works@gmail.com
            </a>
          </p>
        </div>
      </div>

      <section
        className="ask-landing-suggestions"
        aria-label="Suggested questions, refreshed daily"
      >
        <ul>
          {suggestions.map((question) => (
            <li key={question}>
              <button
                type="button"
                className="ask-landing-suggestion"
                onClick={() => {
                  track("ask_suggestion", { question });
                  onPickQuestion(question);
                }}
                disabled={disabled}
              >
                <span className="ask-landing-suggestion-question">{question}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
