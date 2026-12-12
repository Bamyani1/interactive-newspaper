import { describe, expect, it } from "vitest";
import { preparedAnswerChunks, preparedQuestionKey } from "@/src/lib/prepared-answers";

describe("preparedQuestionKey", () => {
  it("treats case, spacing, curly quotes, dashes and closing punctuation as the same question", () => {
    const key = preparedQuestionKey("What did students praise—and criticize—about campus life?");
    expect(preparedQuestionKey("  what did students PRAISE-and criticize-about  campus life ")).toBe(key);
    expect(preparedQuestionKey("How did coverage of women’s athletics change?")).toBe(
      preparedQuestionKey("How did coverage of women's athletics change")
    );
  });

  it("keeps different questions apart", () => {
    expect(preparedQuestionKey("Cost of college in the 1950s?")).not.toBe(
      preparedQuestionKey("Cost of college in the 1960s?")
    );
  });
});

describe("preparedAnswerChunks", () => {
  it("splits on word boundaries and loses nothing", () => {
    const answer = "Tuition rose sharply [1955-03-01-1].\n\nBy 2004 it was a front-page fight [2004-03-01-2].";
    const chunks = preparedAnswerChunks(answer, 20);

    expect(chunks.join("")).toBe(answer);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks.slice(0, -1)) expect(chunk).toMatch(/\s$/);
  });
});
