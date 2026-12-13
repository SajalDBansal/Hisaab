/**
 * Barcodes (doc 37, T34): EAN-13 for 13-digit codes (check digit verified),
 * Code-128 (set B) for anything else, drawn as SVG, and A4 label sheets.
 * Internal codes the app generates are EAN-13 in the 2x "in-store" range.
 */
import { FeatureOffError, featureOn } from "../features";

const EAN_L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const flip = (s: string) =>
  s
    .split("")
    .map((c) => (c === "1" ? "0" : "1"))
    .join("");
const EAN_R = EAN_L.map(flip);
const EAN_G = EAN_R.map((s) => s.split("").reverse().join(""));
const EAN_PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

/** The EAN-13 check digit of the first 12 digits. */
export function ean13CheckDigit(first12: string): number {
  const sum = first12
    .split("")
    .reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

export const isEan13 = (code: string) =>
  /^\d{13}$/.test(code) &&
  ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);

/** 95 modules: 1 = bar. */
export function ean13Modules(code: string): string {
  if (!isEan13(code)) throw new Error("Not a valid EAN-13 barcode.");
  const parity = EAN_PARITY[Number(code[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i++)
    bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(code[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[Number(code[i])];
  return bits + "101";
}

// Code-128 symbol widths (bar, space, ...), values 0-106; 106 is the stop.
const C128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 " +
  "221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 " +
  "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 " +
  "231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 " +
  "112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 " +
  "214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");
export const CODE128_WIDTHS = C128;

/** Code-128 set B modules for printable ASCII text, with its checksum. */
export function code128Modules(text: string): string {
  if (!/^[\x20-\x7e]+$/.test(text))
    throw new Error("A barcode uses letters, digits and common symbols only.");
  const values = [104, ...text.split("").map((c) => c.charCodeAt(0) - 32)];
  const check = values.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103;
  return [...values, check, 106]
    .map((v) =>
      C128[v]
        .split("")
        .map((w, i) => (i % 2 ? "0" : "1").repeat(Number(w)))
        .join(""),
    )
    .join("");
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

/** The barcode as an SVG (EAN-13 when valid, otherwise Code-128), with its text below. */
export function barcodeSvg(code: string, height = 40): string {
  const bits = isEan13(code) ? ean13Modules(code) : code128Modules(code);
  const quiet = 10;
  const width = bits.length + quiet * 2;
  let bars = "";
  for (let i = 0; i < bits.length;) {
    if (bits[i] !== "1") {
      i++;
      continue;
    }
    let run = 1;
    while (bits[i + run] === "1") run++;
    bars += `<rect x="${i + quiet}" y="0" width="${run}" height="${height}"/>`;
    i += run;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height + 12}" preserveAspectRatio="none" style="width:100%;height:100%"><g fill="#000">${bars}</g><text x="${width / 2}" y="${height + 10}" font-size="10" font-family="monospace" text-anchor="middle">${escape(code)}</text></svg>`;
}

/**
 * A barcode as saved (doc 37, T34): trimmed, printable ASCII up to 48
 * characters; 13 digits must carry a valid EAN-13 check digit. "" = none.
 */
export function cleanBarcode(input: string | undefined): string {
  const code = (input ?? "").trim();
  if (!code) return "";
  if (code.length > 48)
    throw new Error("Use at most 48 characters for a barcode.");
  if (!/^[\x21-\x7e]+$/.test(code))
    throw new Error(
      "A barcode uses letters, digits and symbols, without spaces.",
    );
  if (/^\d{13}$/.test(code) && !isEan13(code))
    throw new Error("This EAN-13 barcode's last (check) digit is wrong.");
  return code;
}

/**
 * The next internal EAN-13 code: "2" then an 11-digit running number, then
 * the check digit, one above the highest internal code in use.
 */
export function nextInternalBarcode(used: (string | undefined)[]): string {
  let top = 0;
  for (const code of used)
    if (code && /^2\d{12}$/.test(code) && isEan13(code))
      top = Math.max(top, Number(code.slice(1, 12)));
  const body = `2${String(top + 1).padStart(11, "0")}`;
  return body + ean13CheckDigit(body);
}

export type LabelLayout = "3x10" | "4x12";
export const LABEL_LAYOUTS: Record<
  LabelLayout,
  { cols: number; rows: number; title: string }
> = {
  "3x10": { cols: 3, rows: 10, title: "3 × 10 (30 labels, 70 × 29.7 mm)" },
  "4x12": { cols: 4, rows: 12, title: "4 × 12 (48 labels, 52.5 × 24.75 mm)" },
};

export interface Label {
  name: string;
  /** Sale price in paise; printed when given. */
  price?: number;
  barcode: string;
}

/** A4 label sheets: one label per entry, filled across then down, as many pages as needed. */
export function labelSheetHtml(labels: Label[], layout: LabelLayout): string {
  const { cols, rows } = LABEL_LAYOUTS[layout];
  const w = 210 / cols;
  const h = 297 / rows;
  const perPage = cols * rows;
  const pages: Label[][] = [];
  for (let i = 0; i < labels.length; i += perPage)
    pages.push(labels.slice(i, i + perPage));
  const money = (paise: number) =>
    `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const cell = (l: Label) =>
    `<div class="l"><div class="n">${escape(l.name)}</div>${
      l.price !== undefined ? `<div class="p">${money(l.price)}</div>` : ""
    }<div class="b">${barcodeSvg(l.barcode)}</div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=794"><style>
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}
.s{width:210mm;height:297mm;display:grid;grid-template-columns:repeat(${cols},${w}mm);grid-template-rows:repeat(${rows},${h}mm);page-break-after:always}
.l{padding:1.5mm 3mm;overflow:hidden;display:flex;flex-direction:column;align-items:center}
.n{font-size:${cols > 3 ? 7 : 8}pt;font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.p{font-size:${cols > 3 ? 7 : 8}pt}.b{flex:1;width:100%;min-height:0}
</style></head><body>${pages
    .map((p) => `<div class="s">${p.map(cell).join("")}</div>`)
    .join("")}</body></html>`;
}

/**
 * The barcode to save on an item (doc 37, T34): not sent (an older app, or
 * the module off) keeps the stored one; a new or changed barcode needs the
 * barcodes module on; "" clears it.
 */
export function itemBarcode(
  features: Partial<Record<string, unknown>> | null | undefined,
  current: { barcode?: string | null } | undefined,
  input: { barcode?: string },
): string | undefined {
  if (input.barcode === undefined) return current?.barcode ?? undefined;
  const code = cleanBarcode(input.barcode) || undefined;
  if (code && code !== current?.barcode && !featureOn(features, "barcodes"))
    throw new FeatureOffError("barcodes");
  return code;
}
