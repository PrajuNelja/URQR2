import { describe, expect, it } from "vitest";
import { formatCsvCell } from "../lib/qrSvg";

describe("accounting CSV cells", () => {
  it.each(["=1+1", "+SUM(A1:A2)", "-cmd|' /C calc'!A0", "@SUM(A1:A2)", "  =1+1"])(
    "neutralizes formula text beginning with %s",
    (value) => {
      expect(formatCsvCell(value)).toBe(`'${value}`);
    },
  );

  it.each([-123.45, "-123.45", "0.00", "123.45"])(
    "preserves numeric amount %s as a numeric CSV cell",
    (value) => {
      expect(formatCsvCell(value)).toBe(String(value));
    },
  );

  it("still quotes CSV delimiters and escapes quotes", () => {
    expect(formatCsvCell('Dish, "special"')).toBe('"Dish, ""special"""');
  });
});
