"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useArchive } from "@/features/archive";
import {
  PageShell,
  CathedralBackground,
  Ticker,
  useTickerAnimation,
  EditionPicker,
} from "@/shared";
import { headlines } from "@/shared/landing/data/headlines";
import { markExplicitEditionNavigation } from "@/shared/navigation/editionNavigation";
import { LandingAskTeaser } from "@/features/ask-archive/components/LandingAskTeaser";
import { track } from "@/src/lib/analytics/client";

/** The 1988 NCAA Division III basketball championship issue. */
const FEATURED_EDITION = "1988-03-23";

export default function Home() {
  const { editions } = useArchive();

  // Progressive enhancement: the rails are static and readable without
  // JavaScript, then gain ambient movement when motion is permitted.
  useTickerAnimation();

  // Open on the featured issue when the archive holds it, else the latest
  // (last in the sorted list); the picker overrides either.
  const [userSelectedEdition, setUserSelectedEdition] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const selectedEdition =
    userSelectedEdition ??
    (editions.includes(FEATURED_EDITION)
      ? FEATURED_EDITION
      : editions.length > 0
        ? editions[editions.length - 1]
        : null);

  return (
    <>
      <link
        rel="preload"
        href="/shape/landing-paper.webp"
        as="image"
        type="image/webp"
        media="(min-width: 1025px)"
      />
      <link
        rel="preload"
        href="/shape/landing-paper-wide.webp"
        as="image"
        type="image/webp"
        media="(min-width: 641px) and (max-width: 1024px)"
      />
      <PageShell
        variant="cinema"
        forcedMode="dark"
        backgroundContent={<CathedralBackground />}
        className="cinema-landing-shell"
      >
        {/* TOP TICKER */}
        <Ticker items={headlines} />

        {/* MAIN CONTENT */}
        <main id="main-content" tabIndex={-1} className="cinema-content">
          <div className="cinema-paper">
            <header className="cinema-masthead">
              <h1 className="cinema-title">The Transcript Archive</h1>
              <p className="cinema-subtitle">Read the paper. Ask across decades.</p>
            </header>

            <div
              className={`cinema-paper-grid ${isPickerOpen ? "cinema-paper-grid--picker-open" : ""}`}
            >
              {/* LEFT: Ask flow — daily rotating prompt + Ask CTA */}
              <div className={`cinema-col-brand ${isPickerOpen ? "cinema-col-brand--hidden" : ""}`}>
                <LandingAskTeaser />
                <Link href="/ask" className="cinema-btn-stamp">
                  <span>Ask the archive</span>
                </Link>
              </div>

              {/* DIVIDER */}
              <div className="cinema-divider" aria-hidden="true">
                <span className="cinema-divider-or">or</span>
              </div>

              {/* RIGHT: Read flow — EditionPicker + Read CTA */}
              <div className="cinema-col-action">
                <EditionPicker
                  editions={editions}
                  selectedEdition={selectedEdition}
                  onSelect={(date) => {
                    track("home_change_edition", { date });
                    setUserSelectedEdition(date);
                  }}
                  onOpenChange={setIsPickerOpen}
                />
                {!isPickerOpen &&
                  (selectedEdition ? (
                    <Link
                      href={`/edition/${selectedEdition}`}
                      className="cinema-btn"
                      onClick={() => {
                        track("home_open_issue", {
                          date: selectedEdition,
                          chosen: userSelectedEdition !== null,
                        });
                        markExplicitEditionNavigation(selectedEdition);
                      }}
                    >
                      <span>Open this issue</span>
                      <span className="cinema-btn-arrow" aria-hidden="true">
                        →
                      </span>
                    </Link>
                  ) : (
                    <button type="button" className="cinema-btn" disabled>
                      <span>No Editions Available</span>
                    </button>
                  ))}
              </div>
            </div>

            {/* more ways in, under both columns: your class year and the 1936 campus map */}
            {!isPickerOpen && (
              <div className="cinema-map-row">
                <Link href="/class" className="cinema-map-link">
                  Find your class year <span aria-hidden="true">→</span>
                </Link>
                <Link href="/map" className="cinema-map-link">
                  Walk the 1936 campus map <span aria-hidden="true">→</span>
                </Link>
              </div>
            )}
          </div>

          {/* the walkthrough of how the archive is built, on the author's site */}
          <a
            href="https://anwari.dev/work/transcript-archive"
            target="_blank"
            rel="noopener noreferrer"
            className="cinema-howto"
          >
            How this archive is built
          </a>
        </main>

        {/* BOTTOM TICKER */}
        <Ticker items={headlines} reverse />
      </PageShell>
    </>
  );
}
