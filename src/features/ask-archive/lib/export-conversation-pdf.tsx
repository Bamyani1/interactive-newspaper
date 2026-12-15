"use client";

import React from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Turn } from "../components/Turn";
import type { Turn as TurnData } from "../hooks/askReducer";

const PAGE_FORMAT = "letter";
const PAGE_MARGIN_PT = 36;
const EXPORT_WIDTH_PX = 816;
const EXPORT_PADDING_PX = 48;
const EXPORT_INK = "#111";
const EXPORT_SECONDARY = "#555";
const EXPORT_ACCENT = "#8a1f2d";
const EXPORT_RULE = "#d0d0d0";
const EXPORT_WASH = "#fff7f8";
const EXPORT_PAPER = "#fff";

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    const raf =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : (cb: FrameRequestCallback) => window.setTimeout(() => cb(performance.now()), 0);

    raf(() => {
      raf(() => resolve());
    });
  });
}

function timeout(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));

  await Promise.all(
    images.map(async (img) => {
      if (img.complete) return;

      await Promise.race([
        new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), {
            once: true,
          });
          img.addEventListener("error", () => resolve(), {
            once: true,
          });
        }),
        timeout(2500),
      ]);
    })
  );
}

function safeFilename(question: string | undefined): string {
  const slug = (question ?? "conversation")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .toLowerCase()
    .slice(0, 56)
    .replace(/-+$/g, "");

  return `ask-the-archive-${slug || "conversation"}.pdf`;
}

function renderExportDocument(root: Root, turns: TurnData[]): void {
  flushSync(() => {
    root.render(<ExportDocument turns={turns} />);
  });
}

function ExportDocument({ turns }: { turns: TurnData[] }) {
  return (
    <div className="ask-export-document">
      <header className="ask-export-header">
        <p className="ask-export-kicker">Ask the Archive</p>
        <h1 className="ask-export-title">Conversation export</h1>
      </header>
      <div className="ask-transcript ask-transcript--export">
        {turns.map((turn, i) => (
          <Turn
            key={turn.id}
            turn={turn}
            isLatest={i === turns.length - 1}
            onFollowUp={() => {}}
            onRetry={() => {}}
            exportMode
          />
        ))}
      </div>
    </div>
  );
}

function appendExportHost(): HTMLElement {
  const host = document.createElement("div");
  host.className = "ask-export-root";
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "absolute",
    left: "-10000px",
    top: "0",
    width: `${EXPORT_WIDTH_PX}px`,
    padding: `${EXPORT_PADDING_PX}px`,
    boxSizing: "border-box",
    background: "#fff",
    color: "#111",
    pointerEvents: "none",
    zIndex: "-1",
  });
  document.body.appendChild(host);
  return host;
}

function applyStyle(
  root: HTMLElement,
  selector: string,
  styles: Partial<CSSStyleDeclaration>
): void {
  root.querySelectorAll<HTMLElement>(selector).forEach((element) => {
    Object.assign(element.style, styles);
  });
}

function sanitizeCanvasStyles(root: HTMLElement): void {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];

  elements.forEach((element) => {
    Object.assign(element.style, {
      backgroundColor: "transparent",
      borderColor: EXPORT_RULE,
      boxShadow: "none",
      color: EXPORT_INK,
      outlineColor: EXPORT_ACCENT,
      textShadow: "none",
    });
  });

  root.style.backgroundColor = EXPORT_PAPER;

  applyStyle(
    root,
    [
      ".ask-export-kicker",
      ".ask-turn-user-label",
      ".ask-source-card-category",
      ".ask-citation-link",
      ".ask-answer-image-attr",
    ].join(","),
    { color: EXPORT_ACCENT }
  );
  applyStyle(
    root,
    [
      ".ask-turn-assistant-label",
      ".ask-source-card-date",
      ".ask-source-card-byline",
      ".ask-source-card-snippet",
      ".ask-source-card-num",
      ".ask-photos-panel-label",
      ".ask-photos-panel-overflow",
      ".ask-photos-tile-caption",
      ".ask-photos-tile-attr",
      ".ask-answer-note",
    ].join(","),
    { color: EXPORT_SECONDARY }
  );
  applyStyle(root, ".ask-caveat, .ask-error-inline", {
    backgroundColor: EXPORT_WASH,
    borderColor: EXPORT_ACCENT,
  });
  applyStyle(root, ".ask-caveat-header, .ask-error-inline-label", {
    color: EXPORT_ACCENT,
  });
  applyStyle(root, ".ask-source-thumb-count", {
    backgroundColor: EXPORT_ACCENT,
    color: EXPORT_PAPER,
  });
  applyStyle(root, ".ask-source-thumb-wrapper, .ask-photos-tile-frame", {
    borderColor: EXPORT_INK,
  });
}

// Each capture covers a few pages, not the whole thread: one tall canvas
// went blank past ~74k pixels in Chrome (far less in Safari) and every
// page came out empty. Safari caps a canvas at 16.7M pixels.
const CAPTURE_PIXEL_BUDGET = 12_000_000;
// How far above a page's end to look for a blank row to break on.
const BREAK_SEARCH_CSS_PX = 120;

/** The lowest all-white row in the `search` rows above `end`, so a page break doesn't cut a line in half. */
function pageBreak(canvas: HTMLCanvasElement, end: number, search: number): number {
  const ctx = canvas.getContext("2d");
  const top = Math.max(0, end - search);
  if (!ctx || end - top < 1) return end;
  const { data } = ctx.getImageData(0, top, canvas.width, end - top);
  const rowBytes = canvas.width * 4;
  for (let row = end - top - 1; row > 0; row--) {
    let blank = true;
    for (let i = row * rowBytes; i < (row + 1) * rowBytes; i += 4) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) {
        blank = false;
        break;
      }
    }
    if (blank) return top + row;
  }
  return end;
}

function pageImage(canvas: HTMLCanvasElement, top: number, height: number): string {
  const page = document.createElement("canvas");
  page.width = canvas.width;
  page.height = height;
  page
    .getContext("2d")
    ?.drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height);
  const image = page.toDataURL("image/jpeg", 0.95);
  // an oversized or failed canvas encodes as an empty data URL
  if (image === "data:,") throw new Error("A PDF page could not be drawn.");
  return image;
}

export async function exportConversationPdf(turns: TurnData[]): Promise<void> {
  if (turns.length === 0 || typeof document === "undefined") return;

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const host = appendExportHost();
  const root = createRoot(host);

  try {
    renderExportDocument(root, turns);
    await waitForPaint();

    const documentNode = host.querySelector<HTMLElement>(".ask-export-document");
    if (!documentNode) {
      throw new Error("Export document did not render.");
    }

    await waitForImages(documentNode);
    sanitizeCanvasStyles(documentNode);

    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: PAGE_FORMAT });
    const printableWidth = pdf.internal.pageSize.getWidth() - PAGE_MARGIN_PT * 2;
    const printableHeight = pdf.internal.pageSize.getHeight() - PAGE_MARGIN_PT * 2;
    const docWidth = documentNode.scrollWidth;
    const docHeight = documentNode.scrollHeight;
    const pageCss = Math.floor((printableHeight * docWidth) / printableWidth);
    const scale = Math.min(window.devicePixelRatio || 1, 2);

    const pagesPerCapture = Math.max(
      1,
      Math.floor(CAPTURE_PIXEL_BUDGET / (docWidth * scale * pageCss * scale))
    );

    let pages = 0;
    for (let top = 0; top < docHeight;) {
      const height = Math.min(pageCss * pagesPerCapture, docHeight - top);
      const isLast = top + height >= docHeight;
      const canvas = await html2canvas(documentNode, {
        allowTaint: false,
        backgroundColor: "#fff",
        height,
        logging: false,
        onclone: (clonedDocument) => {
          sanitizeCanvasStyles(clonedDocument.body);
          const clonedExport = clonedDocument.querySelector<HTMLElement>(".ask-export-document");
          if (clonedExport) {
            clonedExport.style.backgroundColor = EXPORT_PAPER;
          }
        },
        scale,
        scrollX: 0,
        scrollY: 0,
        useCORS: true,
        width: docWidth,
        windowHeight: docHeight,
        windowWidth: docWidth,
        y: top,
      });
      const px = canvas.width / docWidth;
      let y = 0;
      while (y < canvas.height) {
        let end = y + Math.floor(pageCss * px);
        if (end >= canvas.height) {
          // the rest starts the next capture, unless this is the end
          if (!isLast) break;
          end = canvas.height;
        } else {
          end = pageBreak(canvas, end, Math.floor(BREAK_SEARCH_CSS_PX * px));
        }
        if (pages++ > 0) pdf.addPage();
        const image = pageImage(canvas, y, end - y);
        pdf.addImage(
          image,
          "JPEG",
          PAGE_MARGIN_PT,
          PAGE_MARGIN_PT,
          printableWidth,
          ((end - y) / px) * (printableWidth / docWidth)
        );
        y = end;
      }
      top = isLast ? docHeight : top + y / px;
    }

    pdf.save(safeFilename(turns[0]?.question));
  } finally {
    root.unmount();
    host.remove();
  }
}
