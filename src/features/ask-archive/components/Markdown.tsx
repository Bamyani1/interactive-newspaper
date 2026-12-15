"use client";

import React, { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prose, ProseCodeBlock } from "@/shared/ui/primitives";
import { InlineAnswerImage } from "./InlineAnswerImage";
import { ANSWER_NOTES, linkCitations, type AnswerNote } from "../lib/citations";
import { revealSource } from "../lib/reveal-source";

interface MarkdownProps {
  children: string;
  /**
   * Optional lookup from agent-style article id (YYYY-MM-DD-N) to the
   * 1-based source index so [YYYY-MM-DD-N] citations become the same
   * scrollable anchors as the pipeline's [Source N] citations.
   */
  articleIdIndex?: Map<string, number>;
  /**
   * The turn this answer belongs to. Citation anchors are scoped to it,
   * matching the ids SourceCard renders, so a citation resolves within
   * its own turn instead of jumping to the first turn in the transcript.
   */
  turnId: string;
  className?: string;
}

type AnchorProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  href?: string;
  children?: React.ReactNode;
  node?: unknown;
};

// Intercept <img> so LLM-emitted inline images render through
// InlineAnswerImage, which upgrades to a clickable caption + chip
// when an AnswerImageContext is present, and falls back to a plain
// lazy <img> otherwise. The wrapper is phrasing content (spans) so
// nesting inside the <p> react-markdown wraps around inline content
// is valid HTML; no paragraph-unwrap required. Drop the element
// entirely if src is empty/undefined so a malformed embed can't
// break layout.
const renderImg: React.FC<React.ImgHTMLAttributes<HTMLImageElement>> = ({ src, alt, ...rest }) => {
  if (typeof src !== "string" || src.trim().length === 0) return null;
  return <InlineAnswerImage {...rest} src={src} alt={alt} />;
};

const renderPre: React.FC<React.HTMLAttributes<HTMLPreElement> & { node?: unknown }> = ({
  node: _node,
  ...rest
}) => {
  void _node;
  return <ProseCodeBlock {...rest} />;
};

// Intercept <a> so in-document citation links get smooth-scroll behavior
// and the ask-citation-link class. External links open in a new tab with
// the usual safety attributes.
// react-markdown's `node` is kept off the DOM, where it rendered as node="[object Object]"
const renderAnchor: React.FC<AnchorProps> = ({ href, children, node: _node, ...rest }) => {
  void _node;
  if (href && href.startsWith("#ask-note-")) {
    const note = ANSWER_NOTES[href.slice("#ask-note-".length) as AnswerNote];
    if (!note) return <>{children}</>;
    return (
      <span className="ask-answer-note" title={note.title} aria-label={note.title}>
        {children}
      </span>
    );
  }
  if (href && href.startsWith("#ask-source-")) {
    // The href carries the turn-scoped element id; its last part is the source number.
    const targetId = href.slice(1);
    return (
      <a
        {...rest}
        className="ask-citation-link"
        href={href}
        onClick={(e) => {
          e.preventDefault();
          revealSource(e.currentTarget, Number(targetId.split("-").pop()));
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a {...rest} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
};

// Stable references so MarkdownBlock's React.memo isn't defeated by a
// fresh object/array identity on every parent render.
const MD_COMPONENTS = { a: renderAnchor, img: renderImg, pre: renderPre };
const MD_PLUGINS = [remarkGfm];

/**
 * Split markdown into top-level blocks on blank lines, keeping fenced
 * code blocks intact. During streaming only the final block's text
 * changes, so every earlier block hits the MarkdownBlock memo and the
 * per-tick re-render cost stays proportional to one paragraph instead
 * of the whole answer.
 */
export function splitMarkdownBlocks(text: string): string[] {
  // Capture the separators so merged segments rejoin with their exact
  // original newlines — fenced code content must stay verbatim.
  const parts = text.split(/(\n{2,})/);
  const blocks: string[] = [];
  let openFence = false;
  let pendingSeparator = "";
  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 1) {
      pendingSeparator = parts[i];
      continue;
    }
    const segment = parts[i];
    // A segment starting with an ordered-list marker continues the
    // previous block — splitting a loose "1. / 2." list would reset
    // its numbering to 1 in the second <ol>.
    const continuesList = blocks.length > 0 && /^\d+\.\s/.test(segment);
    if ((openFence || continuesList) && blocks.length > 0) {
      blocks[blocks.length - 1] += pendingSeparator + segment;
    } else {
      blocks.push(segment);
    }
    const fences = blocks[blocks.length - 1].match(/^```/gm);
    openFence = Boolean(fences && fences.length % 2 === 1);
  }
  return blocks.filter((b) => b.trim().length > 0);
}

const MarkdownBlock = React.memo<{ text: string }>(
  ({ text }) => (
    <ReactMarkdown remarkPlugins={MD_PLUGINS} components={MD_COMPONENTS}>
      {text}
    </ReactMarkdown>
  ),
  (prev, next) => prev.text === next.text
);
MarkdownBlock.displayName = "MarkdownBlock";

/**
 * Markdown renderer for answer text. Uses react-markdown + remark-gfm so
 * code blocks, lists, tables, and strikethrough render correctly. Pre-
 * processes citation tokens ([Source N], [YYYY-MM-DD-N]) into anchor
 * links that scroll to the matching source card, then renders per-block
 * with memoization so streaming ticks re-parse only the growing block.
 */
export const Markdown: React.FC<MarkdownProps> = ({
  children,
  articleIdIndex,
  turnId,
  className,
}) => {
  const blocks = useMemo(
    () => splitMarkdownBlocks(linkCitations(children, turnId, articleIdIndex)),
    [children, turnId, articleIdIndex]
  );

  const rendered = blocks.map((block, i) => <MarkdownBlock key={i} text={block} />);

  // Wrap the markdown in the <Prose> primitive so every RAG answer
  // picks up the Direction-A prose typography defined in
  // markdown-prose.css. When a className is provided by the caller,
  // keep it on a wrapper <div> and apply .prose alongside it so both
  // the legacy per-parent class AND the new prose spec style the
  // content. The streaming cursor in typing-cursor.css matches both
  // .ask-turn-answer > :last-child and .ask-turn-answer > .prose >
  // :last-child, so the per-block fragments preserve the trailing-
  // cursor invariant — each block renders its elements directly with
  // no extra wrapper.
  if (!className) {
    return <Prose measure="narrow">{rendered}</Prose>;
  }

  return <div className={`${className} prose`}>{rendered}</div>;
};
