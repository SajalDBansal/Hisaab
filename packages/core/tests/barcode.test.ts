import { describe, expect, test } from "bun:test";
import {
  CODE128_WIDTHS,
  barcodeSvg,
  cleanBarcode,
  code128Modules,
  ean13CheckDigit,
  ean13Modules,
  isEan13,
  labelSheetHtml,
  nextInternalBarcode,
} from "../src/print/barcode";

describe("barcodes (doc 37, T34)", () => {
  test("EAN-13 check digits and bars", () => {
    expect(ean13CheckDigit("890100000000")).toBe(2);
    expect(isEan13("4006381333931")).toBe(true);
    expect(isEan13("4006381333932")).toBe(false);
    const bits = ean13Modules("4006381333931");
    expect(bits).toHaveLength(95);
    expect(bits.startsWith("101") && bits.endsWith("101")).toBe(true);
    expect(bits.slice(45, 50)).toBe("01010");
  });

  test("Code-128 symbols are 11 modules (stop 13) and the text is checked", () => {
    expect(CODE128_WIDTHS).toHaveLength(107);
    for (const [i, w] of CODE128_WIDTHS.entries())
      expect(w.split("").reduce((s, d) => s + Number(d), 0)).toBe(
        i === 106 ? 13 : 11,
      );
    // Start B + "A" + check + stop.
    expect(code128Modules("A")).toHaveLength(11 * 3 + 13);
    expect(() => code128Modules("é")).toThrow();
  });

  test("barcodes as saved and the next internal code", () => {
    expect(cleanBarcode("  ABC-123 ")).toBe("ABC-123");
    expect(cleanBarcode("")).toBe("");
    expect(() => cleanBarcode("4006381333932")).toThrow(/check/);
    expect(() => cleanBarcode("a b")).toThrow(/spaces/);
    const first = nextInternalBarcode([]);
    expect(first).toMatch(/^200000000001\d$/);
    expect(isEan13(first)).toBe(true);
    expect(nextInternalBarcode([first, "8901000000001"]).slice(0, 12)).toBe(
      "200000000002",
    );
  });

  test("SVG and A4 label sheets", () => {
    expect(barcodeSvg("4006381333931")).toContain("<rect");
    const html = labelSheetHtml(
      Array.from({ length: 31 }, () => ({
        name: "Tea <500 g>",
        price: 12050,
        barcode: "TEA500",
      })),
      "3x10",
    );
    expect(html.match(/class="s"/g)).toHaveLength(2);
    expect(html).toContain("Tea &lt;500 g&gt;");
    expect(html).toContain("₹120.50");
  });
});
