import { describe, expect, it } from "vitest";
import { detectDelimiter, parseCsv, toCsv } from "./csv";

describe("csv", () => {
  it("reads quotes, escaped quotes, newlines in quotes, CRLF and a BOM", () => {
    const text = '﻿Name,Product,Note\r\n"Rahim, Md","Baby ""Pro"" Bag","line1\nline2"\r\nKarim,Toy,\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ["Name", "Product", "Note"],
      ["Rahim, Md", 'Baby "Pro" Bag', "line1\nline2"],
      ["Karim", "Toy", ""],
    ]);
  });
  it("detects semicolons and tabs", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("writes CSV that reads back, and defuses spreadsheet formulas", () => {
    const rows = [["Name", "Note"], ['A "quoted", name', "=HYPERLINK(1)"]];
    const out = toCsv(rows);
    expect(parseCsv(out)).toEqual([["Name", "Note"], ['A "quoted", name', "'=HYPERLINK(1)"]]);
  });
});
