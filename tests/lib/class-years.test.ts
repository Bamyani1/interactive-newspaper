import { describe, expect, it } from "vitest";
import {
  classWindow,
  countEditionsByClass,
  parseClassYear,
  schoolYearIndex,
  schoolYearLabel,
  seniorClassOf,
} from "@/src/lib/class-years";

describe("class years", () => {
  it("runs a class's four years from July to June", () => {
    expect(classWindow(1988)).toEqual({ startDate: "1984-07-01", endDate: "1988-06-30" });
  });

  it("puts each date in the school year that ends the next June", () => {
    expect(seniorClassOf("1987-09-09")).toBe(1988);
    expect(seniorClassOf("1988-03-23")).toBe(1988);
    expect(seniorClassOf("1988-06-30")).toBe(1988);
    expect(seniorClassOf("1988-07-01")).toBe(1989);
  });

  it("numbers the school years from first to senior", () => {
    expect(schoolYearIndex("1984-09-06", 1988)).toBe(0);
    expect(schoolYearIndex("1986-02-07", 1988)).toBe(1);
    expect(schoolYearIndex("1986-10-03", 1988)).toBe(2);
    expect(schoolYearIndex("1988-03-23", 1988)).toBe(3);
    expect(schoolYearIndex("1984-05-17", 1988)).toBeNull();
    expect(schoolYearIndex("1988-08-23", 1988)).toBeNull();
    expect(schoolYearLabel(1988, 0)).toBe("1984–85");
    expect(schoolYearLabel(2001, 3)).toBe("2000–01");
  });

  it("counts an issue toward each of the four classes on campus that day", () => {
    const counts = countEditionsByClass(["1988-03-23", "1988-09-14"]);
    expect([...counts]).toEqual([
      [1988, 1],
      [1989, 2],
      [1990, 2],
      [1991, 2],
      [1992, 1],
    ]);
  });

  it("accepts only four-digit years", () => {
    expect(parseClassYear("1988")).toBe(1988);
    expect(parseClassYear("88")).toBeNull();
    expect(parseClassYear("1988x")).toBeNull();
    expect(parseClassYear("0042")).toBeNull();
  });
});
