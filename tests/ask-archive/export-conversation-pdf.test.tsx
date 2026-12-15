import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Turn } from "@/features/ask-archive/hooks/askReducer";

const { html2canvasMock, pdfMocks } = vi.hoisted(() => ({
  html2canvasMock: vi.fn(),
  pdfMocks: {
    addImage: vi.fn(),
    addPage: vi.fn(),
    save: vi.fn(),
    jsPDF: vi.fn(),
  },
}));

vi.mock("html2canvas", () => ({
  default: html2canvasMock,
}));

vi.mock("jspdf", () => ({
  jsPDF: pdfMocks.jsPDF,
}));

import { exportConversationPdf } from "@/features/ask-archive/lib/export-conversation-pdf";

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    id: "t-1",
    question: "What happened at OWU?",
    answer: "First paragraph.\n\nSecond paragraph.\n\nThird paragraph [Source 1].",
    status: "done",
    sourceArticles: [
      {
        id: "1960-01-07-0",
        headline: "Source Story",
        editionDate: "1960-01-07",
        category: "News",
        summary: "Summary",
        byline: "Reporter",
        bodySnippet: "A source snippet that must be in the PDF.",
        distance: 0.25,
        imageUrls: [],
        imageCaptions: [],
      },
    ],
    citations: [],
    meta: null,
    confidence: "high",
    requestId: "req-1",
    mode: "text",
    createdAt: 0,
    ...overrides,
  };
}

function makeCanvas(width = 816, height = 1600): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  Object.defineProperty(canvas, "width", { value: width });
  Object.defineProperty(canvas, "height", { value: height });
  return canvas;
}

// jsdom has no layout or canvas: give the export document a size and the
// canvases an all-white 2D context.
let docHeight = 1600;
const DOC_WIDTH = 816;
const LETTER_PRINTABLE = { width: 540, height: 720 };
const PAGE_CSS = Math.floor((LETTER_PRINTABLE.height * DOC_WIDTH) / LETTER_PRINTABLE.width);
const sizeOf = (el: Element, value: number) =>
  el.classList.contains("ask-export-document") ? value : 0;
Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
  configurable: true,
  get() {
    return sizeOf(this, DOC_WIDTH);
  },
});
Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get() {
    return sizeOf(this, docHeight);
  },
});
const toDataURL = vi.fn(() => "data:image/jpeg;base64,test");
HTMLCanvasElement.prototype.toDataURL = toDataURL;
HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
  drawImage: vi.fn(),
  getImageData: (_x: number, _y: number, w: number, h: number) => ({
    data: new Uint8ClampedArray(w * h * 4).fill(255),
  }),
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;

// total height drawn across pages, in points
const drawnHeight = () =>
  pdfMocks.addImage.mock.calls.reduce((sum, call) => sum + (call[5] as number), 0);

describe("exportConversationPdf", () => {
  let capturedText = "";
  let capturedHtml = "";

  beforeEach(() => {
    capturedText = "";
    capturedHtml = "";
    docHeight = 1600;
    toDataURL.mockClear();
    html2canvasMock.mockReset();
    pdfMocks.addImage.mockReset();
    pdfMocks.addPage.mockReset();
    pdfMocks.save.mockReset();
    pdfMocks.jsPDF.mockReset();
    // `new jsPDF()`: an arrow function can't be constructed under Vitest 4.
    pdfMocks.jsPDF.mockImplementation(function () {
      return {
        internal: {
          pageSize: {
            getWidth: () => 612,
            getHeight: () => 792,
          },
        },
        addImage: pdfMocks.addImage,
        addPage: pdfMocks.addPage,
        save: pdfMocks.save,
      };
    });
    html2canvasMock.mockImplementation(
      async (node: HTMLElement, options: { width: number; height: number }) => {
        capturedText = node.textContent ?? "";
        capturedHtml = node.innerHTML;
        return makeCanvas(options.width, options.height);
      }
    );
  });

  afterEach(() => {
    document.querySelectorAll(".ask-export-root").forEach((node) => {
      node.remove();
    });
  });

  it("renders the full transcript with expanded sources before saving a PDF", async () => {
    await exportConversationPdf([
      makeTurn({
        id: "t-previous",
        question: "Earlier question?",
      }),
      makeTurn({
        id: "t-current",
        question: "Current question?",
      }),
    ]);

    expect(html2canvasMock).toHaveBeenCalledTimes(1);
    expect(capturedText).toContain("Earlier question?");
    expect(capturedText).toContain("Third paragraph");
    expect(capturedText).toContain("Source Story");
    expect(capturedText).toContain("A source snippet that must be in the PDF.");
    expect(capturedHtml).toContain("ask-source-list-content");
    expect(pdfMocks.save).toHaveBeenCalledWith("ask-the-archive-earlier-question.pdf");
    expect(document.querySelector(".ask-export-root")).toBeNull();
  });

  it("splits tall captures across multiple PDF pages", async () => {
    docHeight = 2400;

    await exportConversationPdf([makeTurn()]);

    expect(pdfMocks.addImage).toHaveBeenCalledTimes(3);
    expect(pdfMocks.addPage).toHaveBeenCalledTimes(2);
  });

  // Each page used to draw the whole capture shifted up by one page, so the
  // margins showed 3-4 lines of the neighbouring page twice.
  it("draws every part of the transcript exactly once", async () => {
    docHeight = 5000;

    await exportConversationPdf([makeTurn()]);

    const expected = (docHeight * LETTER_PRINTABLE.width) / DOC_WIDTH;
    expect(drawnHeight()).toBeCloseTo(expected, 0);
    expect(pdfMocks.addImage).toHaveBeenCalledTimes(pdfMocks.addPage.mock.calls.length + 1);
  });

  // One tall canvas went blank past ~74k pixels and every page came out empty.
  it("captures a long thread a few pages at a time", async () => {
    docHeight = 40_000;

    await exportConversationPdf([makeTurn()]);

    const heights = html2canvasMock.mock.calls.map((call) => call[1].height as number);
    expect(heights.length).toBeGreaterThan(1);
    // jsdom's devicePixelRatio is 1: 12M pixels / (816 x 1088) = 13 pages
    expect(Math.max(...heights)).toBeLessThanOrEqual(PAGE_CSS * 13);
    expect(drawnHeight()).toBeCloseTo((docHeight * LETTER_PRINTABLE.width) / DOC_WIDTH, 0);
  });

  it("fails loudly instead of saving blank pages", async () => {
    toDataURL.mockReturnValueOnce("data:,");

    await expect(exportConversationPdf([makeTurn()])).rejects.toThrow(/could not be drawn/);
    expect(pdfMocks.save).not.toHaveBeenCalled();
  });

  it("cleans up the temporary export DOM if capture fails", async () => {
    html2canvasMock.mockRejectedValueOnce(new Error("capture failed"));

    await expect(exportConversationPdf([makeTurn()])).rejects.toThrow("capture failed");

    expect(document.querySelector(".ask-export-root")).toBeNull();
  });
});
