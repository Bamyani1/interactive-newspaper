"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Square } from "lucide-react";
import { MAX_QUESTION_LENGTH, QUESTION_COUNTER_THRESHOLD } from "@/src/lib/ask-limits";

interface ComposerProps {
  disabled?: boolean;
  /**
   * An answer is arriving. The composer stays usable — the reader can
   * draft their next question while they read — but Send becomes Stop
   * and Enter is inert, because a second submit would start another
   * pipeline server-side and cut this answer off mid-sentence.
   */
  isStreaming?: boolean;
  onSubmit: (question: string) => void;
  /** Interrupt the answer in progress, keeping the text so far. */
  onStop?: () => void;
  /**
   * Bump to move focus back to the composer. Nothing is cleared — the
   * textarea empties on submit, and a draft typed during generation has
   * to survive. Focus is skipped on coarse pointers, where stealing it
   * opens the on-screen keyboard over the answer the reader is reading.
   */
  focusSignal?: string | number;
}

const MAX_ROWS = 8;

export const Composer: React.FC<ComposerProps> = ({
  disabled,
  isStreaming = false,
  onSubmit,
  onStop,
  focusSignal,
}) => {
  const [value, setValue] = useState("");
  // A paste past the limit is cut by maxLength without a word; say so.
  const [pasteCut, setPasteCut] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    // The CSS rows/min-height contract is already the correct one-line
    // geometry. Measuring an empty textarea after mount includes its
    // padding in scrollHeight and made the composer grow by ~25px during
    // first hydration on mobile.
    if (!el.value) {
      el.style.height = "";
      el.style.overflowY = "hidden";
      return;
    }
    el.style.height = "auto";
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const maxHeight = lineHeight * MAX_ROWS;
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    resize();
  }, [value, resize]);

  // Esc stops an answer from anywhere on the page, not only from the
  // question box; an open dialog (the article reader) keeps Esc for itself.
  useEffect(() => {
    if (!isStreaming || !onStop) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      onStop();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isStreaming, onStop]);

  useEffect(() => {
    if (focusSignal === undefined) return;
    // A touch device answers this true. Focusing there raises the
    // on-screen keyboard, which covers the answer that just arrived.
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches) return;
    textareaRef.current?.focus();
  }, [focusSignal]);

  const handleSubmit = useCallback(() => {
    const trimmed = value.trim();
    if (!trimmed || disabled || isStreaming) return;
    onSubmit(trimmed);
    setValue("");
    setPasteCut(false);
  }, [value, disabled, isStreaming, onSubmit]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      // Swallowed rather than passed through even while streaming: a
      // newline on Enter would be a surprise for a key that sends.
      e.preventDefault();
      handleSubmit();
    } else if (e.key === "Escape") {
      if (isStreaming) {
        e.preventDefault();
        onStop?.();
        return;
      }
      textareaRef.current?.blur();
    }
  };

  return (
    <div className="ask-composer">
      <form
        className="ask-composer-row"
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        <textarea
          ref={textareaRef}
          className="ask-composer-textarea"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (e.target.value.length < MAX_QUESTION_LENGTH) setPasteCut(false);
          }}
          onPaste={(e) => {
            const el = e.currentTarget;
            const kept = el.value.length - (el.selectionEnd - el.selectionStart);
            setPasteCut(kept + e.clipboardData.getData("text").length > MAX_QUESTION_LENGTH);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Ask your own question…"
          rows={1}
          maxLength={MAX_QUESTION_LENGTH}
          disabled={disabled}
          aria-label="Ask a question"
        />
        {isStreaming ? (
          <button
            type="button"
            className="ask-composer-send ask-composer-stop"
            onClick={onStop}
            aria-label="Stop generating"
          >
            <span className="ask-composer-send-label">Stop</span>
            <Square size={11} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="submit"
            className="ask-composer-send"
            disabled={disabled || !value.trim()}
            aria-label="Send question"
          >
            <span className="ask-composer-send-label">Send</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </form>
      {value.length >= QUESTION_COUNTER_THRESHOLD ? (
        <p className="ask-composer-counter" aria-live="polite">
          {pasteCut
            ? `Your paste was cut to ${MAX_QUESTION_LENGTH.toLocaleString("en-US")} characters, the longest a question can be.`
            : `${MAX_QUESTION_LENGTH - value.length} characters left`}
        </p>
      ) : (
        // The keys are only discoverable if something says them. Hidden
        // on coarse pointers, where there is no keyboard to press them
        // on and the line would only cost vertical space.
        <p className="ask-composer-hint">
          <kbd>Enter</kbd> sends · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · <kbd>Esc</kbd> stops
          · <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> new conversation
        </p>
      )}
    </div>
  );
};
