import React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { PageShell } from "@/shared";
import { TimeControls } from "@/features/time-controls";
import { SiteFooter } from "@/features/footer";
import { readCorpusCounts } from "@/src/lib/corpus-counts";

export const metadata: Metadata = { title: "About — The Transcript Archive" };

export default async function AboutPage() {
  const corpus = await readCorpusCounts();
  return (
    <PageShell variant="default" hasHeader>
      <TimeControls />
      <main id="main-content" tabIndex={-1} className="w-full flex-1">
        <div className="max-w-3xl mx-auto px-6 py-10">
          <p className="text-xs uppercase tracking-widest text-[var(--color-text-secondary)] mb-3">
            About
          </p>
          <h1 className="font-header text-3xl mb-4 text-balance">The Transcript Archive</h1>
          <p className="text-lg text-[var(--color-text-primary)] leading-relaxed mb-4">
            <em>The Transcript</em> has reported on Ohio Wesleyan since 1867. This archive puts its
            pages from {corpus.firstYear} to {corpus.lastYear} back in front of the people who
            lived them.
          </p>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed mb-4">
            Alumni can{" "}
            <Link
              href="/class"
              data-audit-inline-text-link="WCAG 2.5.8 exempts a link set inline in a sentence of body copy."
              className="text-[var(--color-text-primary)] underline decoration-[var(--color-accent)]/40 underline-offset-4 hover:text-[var(--color-accent)] hover:decoration-[var(--color-accent)] transition-colors"
            >
              find their class year
            </Link>{" "}
            and read what campus was talking about while they were here. Students, faculty and
            staff can research decades of campus life in plain language, with every answer tied to
            the articles it came from. The university&rsquo;s own story is all here: its
            presidents and championships, its protests and traditions, told as students reported
            them at the time.
          </p>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed">
            So far the archive holds {corpus.editionCount.toLocaleString("en-US")} issues and{" "}
            {corpus.articleCount.toLocaleString("en-US")} articles. Every issue from the 1980s is
            here; other decades have a few issues each, and more are added as they are digitised.
          </p>

          <hr className="my-10 border-0 border-t border-[var(--color-rule-hairline)]" />

          <p className="text-xs uppercase tracking-widest text-[var(--color-text-secondary)] mb-3">
            How it was built
          </p>
          <h2 className="font-header text-2xl mb-4 text-balance">
            From bulk scans to a searchable, AI-augmented archive
          </h2>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed mb-4">
            For decades, <em>The Transcript</em>&rsquo;s print editions existed only as bulk scanned TIF
            files in the OCLC CONTENTdm archive &mdash; unsearchable, unstructured, and effectively
            invisible to anyone who didn&rsquo;t already know the exact date they were looking for.
            The goal of this project was to turn half a century of that print history
            (1950&ndash;2006) into a tool anyone can query in plain language.
          </p>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed mb-4">
            A Python OCR pipeline converts each raw scan into structured articles, advertisements,
            and cropped images. A TypeScript retrieval system then indexes that content as
            1024-dimension Voyage AI embeddings of article text and photos in Postgres with
            pgvector. To answer a question it plans a search for each period the question covers,
            combines vector similarity with full-text relevance, reranks what it finds, and writes
            an answer grounded in cited source articles rather than invented.
          </p>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed mb-4">
            Today the archive holds {corpus.editionCount.toLocaleString("en-US")} editions (
            {corpus.firstYear}&ndash;{corpus.lastYear}) and{" "}
            {corpus.articleCount.toLocaleString("en-US")} articles with their advertisements,
            alongside period-accurate weather (1950&ndash;2006) and US music-chart (1958&ndash;2010)
            sidebars that place each edition in its moment. Retrieval is designed around versioned,
            immutable index builds so results stay reproducible as the corpus grows.
          </p>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed">
            The stack: Next.js 16 and React 19 on the front end; TypeScript throughout; a Python
            3.12 OCR pipeline; Neon Postgres with pgvector for storage and retrieval; Cloudflare R2
            for image assets; Anthropic&rsquo;s Claude for OCR and answers, Voyage AI for
            embeddings; and Vercel for deployment. Deeper write-ups of each subsystem live in the{" "}
            <a
              href="https://github.com/Bamyani1/interactive-newspaper/tree/main/docs/architecture"
              target="_blank"
              rel="noopener noreferrer"
              data-audit-inline-text-link="WCAG 2.5.8 exempts a link set inline in a sentence of body copy."
              className="text-[var(--color-text-primary)] underline decoration-[var(--color-accent)]/40 underline-offset-4 hover:text-[var(--color-accent)] hover:decoration-[var(--color-accent)] transition-colors"
            >
              architecture docs
            </a>
            .
          </p>

          <hr className="my-10 border-0 border-t border-[var(--color-rule-hairline)]" />

          <p className="text-xs uppercase tracking-widest text-[var(--color-text-secondary)] mb-3">
            Who built this
          </p>
          <h2 className="font-header text-2xl mb-4 text-balance">Mostafa Anwari</h2>
          <p className="text-base text-[var(--color-text-secondary)] leading-relaxed mb-4">
            I designed and built The Transcript Archive end to end &mdash; the OCR and data
            pipelines, the retrieval system, and the reading experience &mdash; to make a piece of
            Ohio Wesleyan&rsquo;s history genuinely usable again. I&rsquo;m happy to talk through
            any part of how it works.
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <a
              href="mailto:anwari.works@gmail.com"
              className="inline-flex items-center min-h-[44px] text-base text-[var(--color-text-primary)] underline decoration-[var(--color-accent)]/40 underline-offset-4 hover:text-[var(--color-accent)] hover:decoration-[var(--color-accent)] transition-colors"
            >
              anwari.works@gmail.com
            </a>
            <a
              href="https://github.com/Bamyani1/interactive-newspaper"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center min-h-[44px] text-base text-[var(--color-text-primary)] underline decoration-[var(--color-accent)]/40 underline-offset-4 hover:text-[var(--color-accent)] hover:decoration-[var(--color-accent)] transition-colors"
            >
              Source on GitHub
            </a>
            <a
              href="https://anwari.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center min-h-[44px] text-base text-[var(--color-text-primary)] underline decoration-[var(--color-accent)]/40 underline-offset-4 hover:text-[var(--color-accent)] hover:decoration-[var(--color-accent)] transition-colors"
            >
              anwari.dev
            </a>
          </div>
          <p className="mt-10 text-sm text-[var(--color-text-secondary)] leading-relaxed">
            We keep anonymous visit statistics and the questions people ask, to improve the
            archive. They hold no names or IP addresses.
          </p>
        </div>
      </main>
      <SiteFooter />
    </PageShell>
  );
}
