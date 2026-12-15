import { describe, it, expect } from "vitest";
import { cleanByline, cleanWriterPosition } from "@/src/lib/byline";

describe("cleanByline", () => {
  it("drops the OCR's empty markers", () => {
    for (const value of ["None", "null", " NULL ", "", null, undefined]) {
      expect(cleanByline(value)).toBeNull();
      expect(cleanWriterPosition(value)).toBeNull();
    }
  });

  it("drops a writer position that only names the paper", () => {
    for (const value of ["The Transcript", "Transcript Staff", "the transcript "]) {
      expect(cleanWriterPosition(value)).toBeNull();
    }
    expect(cleanWriterPosition("Transcript Columnist")).toBe("Transcript Columnist");
    expect(cleanWriterPosition("Sports")).toBe("Sports");
  });

  it("drops body text that landed in the byline", () => {
    expect(
      cleanByline(
        "agreeing to match advertising revenue for the second issue, WCSA knowingly set up"
      )
    ).toBeNull();
    expect(
      cleanByline(
        "March 22 all those intending to vote in the primaries must be registered with their board"
      )
    ).toBeNull();
  });

  it("keeps real bylines, short lowercase ones and long attributions", () => {
    for (const value of [
      "j.m.a.",
      "Dave Tessier '03 and Jennifer Hefner '03",
      "Paul Kisseberth as told to Mike Schwartz",
      "Students Against Apartheid C.O.P.E. Peace and Justice House Women's House",
    ]) {
      expect(cleanByline(value)).toBe(value);
    }
  });

  it("shortens a long list of signatories", () => {
    expect(
      cleanByline(
        "Mike King, Scott Donaldson, Kathryn Ogletree, Stewart Peckham, John Powers, Christine Rhea, Marc Seger"
      )
    ).toBe("Mike King, Scott Donaldson, Kathryn Ogletree and 4 others");
  });
});
