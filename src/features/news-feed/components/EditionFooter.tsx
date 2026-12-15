"use client";

import React, { useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { SiteFooter } from "@/features/footer";

interface EditionFooterProps {
  onPreviousEdition?: () => void;
  canGoToPreviousEdition?: boolean;
  onNextEdition: () => void;
  canGoToNextEdition: boolean;
  isPending?: boolean;
}

export const EditionFooter: React.FC<EditionFooterProps> = ({
  onPreviousEdition,
  canGoToPreviousEdition = false,
  onNextEdition,
  canGoToNextEdition,
  isPending = false,
}) => {
  // which button started the navigation, so only that one says it's opening
  const [going, setGoing] = useState<"previous" | "next" | null>(null);
  const [wasPending, setWasPending] = useState(isPending);
  if (wasPending !== isPending) {
    setWasPending(isPending);
    if (!isPending) setGoing(null);
  }
  const opening = (direction: "previous" | "next") => isPending && going === direction;

  return (
    <SiteFooter
      primaryAction={
        <>
          {onPreviousEdition ? (
            <button
              type="button"
              onClick={() => {
                setGoing("previous");
                onPreviousEdition();
              }}
              disabled={!canGoToPreviousEdition || isPending}
              className="group flex items-center justify-center gap-2 overflow-visible"
              aria-busy={opening("previous")}
            >
              <span
                className="inline-flex shrink-0 items-center transition-transform group-hover:-translate-x-0.5 group-disabled:translate-x-0"
                aria-hidden
              >
                <ArrowLeft size={18} className="text-current" strokeWidth={2.25} />
              </span>
              {opening("previous") ? (
                "Opening Edition…"
              ) : (
                <>
                  <span className="max-sm:sr-only">See </span>Previous
                  <span className="max-sm:sr-only"> Edition</span>
                </>
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setGoing("next");
              onNextEdition();
            }}
            disabled={!canGoToNextEdition || isPending}
            className="group flex items-center justify-center gap-2 overflow-visible"
            aria-busy={opening("next")}
          >
            {/* phones show just "Previous" and "Next", so the two fit side by side */}
            {opening("next") ? (
              "Opening Edition…"
            ) : (
              <>
                <span className="max-sm:sr-only">See </span>Next
                <span className="max-sm:sr-only"> Edition</span>
              </>
            )}
            <span
              className="inline-flex shrink-0 items-center transition-transform group-hover:translate-x-0.5 group-disabled:translate-x-0"
              aria-hidden
            >
              <ArrowRight size={18} className="text-current" strokeWidth={2.25} />
            </span>
          </button>
        </>
      }
    />
  );
};
