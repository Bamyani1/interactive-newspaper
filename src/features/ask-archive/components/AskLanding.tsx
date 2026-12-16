"use client";

import React, { useMemo } from "react";
import { getQuestionPrompt, pickDailyQuestion, pickSuggestions } from "../data/question-pool";

interface AskLandingProps {
  /** Fire the given question against the live /api/ask flow. */
  onPickQuestion: (question: string) => void;
  /** Keep suggestions visible but inert while a saved session restores. */
  disabled?: boolean;
  /** UTC date seed rendered by the route server component. */
  suggestionDate?: string;
  /**
   * Real corpus size, counted server-side. The stats line used to hardcode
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

  return (
    <div className="ask-landing">
      <div className="ask-landing-intro">
        <h1 className="ask-landing-title">What did students say?</h1>
        <p className="ask-landing-lede">
          Search more than five decades of <cite>The Transcript</cite>. Compare eras, trace
          campus debates, and uncover everyday student life.
        </p>
        <p className="ask-landing-stats">
          <span>
            Primary-source research from 1950 to 2006
            {corpus ? (
              <>
                {": "}
                <span className="ask-landing-figure">
                  {corpus.editionCount.toLocaleString("en-US")} editions
                </span>
                {" and "}
                <span className="ask-landing-figure">
                  {corpus.articleCount.toLocaleString("en-US")} articles
                </span>
              </>
            ) : null}
            .
          </span>{" "}
          <span>Answers cite primary sources. Always verify.</span>
        </p>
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
                onClick={() => onPickQuestion(question)}
                disabled={disabled}
              >
                <span className="ask-landing-suggestion-lens">
                  {getQuestionPrompt(question)?.lens ?? "Explore the archive"}
                </span>
                <span className="ask-landing-suggestion-question">{question}</span>
                <span className="ask-landing-suggestion-verb" aria-hidden="true">
                  Ask
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
