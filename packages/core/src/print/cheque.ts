/**
 * Cheque printing (doc 37, T46). Each bank account keeps its own layout in
 * millimetres from the cheque's top-left corner, so the payee, the amount in
 * words and figures, the date boxes and the "A/c payee" crossing land on the
 * printed leaf. A test print draws the outline and every field on plain paper
 * so it can be held against a cheque leaf and adjusted.
 */
import { amountInWords, formatAmount } from "../money";
import type { Paise } from "../types";

export interface ChequePoint {
  /** Millimetres from the left edge. */
  x: number;
  /** Millimetres from the top edge. */
  y: number;
}

export interface ChequeLayout {
  /** Leaf size in mm; the CTS-2010 standard leaf is 202 × 92 mm. */
  width: number;
  height: number;
  /** Top-left of the first of eight date boxes (D D M M Y Y Y Y), `gap` mm apart. */
  date: ChequePoint & { gap: number };
  payee: ChequePoint & { width: number };
  /** Amount in words: first line, and where it continues. */
  words: ChequePoint & { width: number };
  words2: ChequePoint & { width: number };
  figures: ChequePoint;
  /** Two lines across the top-left corner with "A/c payee only". */
  acPayee: ChequePoint & { show: boolean };
  /** "For <firm>" above the signature space. */
  signature: ChequePoint & { show: boolean };
  /** Type size in points. */
  fontSize: number;
}

/** A standard CTS-2010 leaf (202 × 92 mm) as most Indian banks print them. */
export const DEFAULT_CHEQUE_LAYOUT: ChequeLayout = {
  width: 202,
  height: 92,
  date: { x: 153, y: 7, gap: 5.6 },
  payee: { x: 18, y: 21, width: 150 },
  words: { x: 30, y: 30, width: 135 },
  words2: { x: 8, y: 38.5, width: 140 },
  figures: { x: 160, y: 37 },
  acPayee: { x: 6, y: 6, show: true },
  signature: { x: 145, y: 66, show: true },
  fontSize: 11,
};

/** Numbers each field may take (mm, or points for the type size). */
export const CHEQUE_LIMITS = {
  width: [120, 250],
  height: [60, 120],
  gap: [3, 10],
  fieldWidth: [20, 230],
  fontSize: [8, 16],
} as const;

/** Problems with a layout, as plain sentences; empty when it can be printed. */
export function chequeLayoutProblems(layout: ChequeLayout): string[] {
  const problems: string[] = [];
  const within = (value: number, [min, max]: readonly [number, number]) =>
    Number.isFinite(value) && value >= min && value <= max;
  if (!within(layout.width, CHEQUE_LIMITS.width))
    problems.push("Cheque width must be 120 to 250 mm.");
  if (!within(layout.height, CHEQUE_LIMITS.height))
    problems.push("Cheque height must be 60 to 120 mm.");
  if (!within(layout.date.gap, CHEQUE_LIMITS.gap))
    problems.push("Date box spacing must be 3 to 10 mm.");
  if (!within(layout.fontSize, CHEQUE_LIMITS.fontSize))
    problems.push("Type size must be 8 to 16 pt.");
  const fields: [string, ChequePoint & { width?: number }][] = [
    ["Date", { ...layout.date, width: layout.date.gap * 8 }],
    ["Payee", layout.payee],
    ["Amount in words", layout.words],
    ["Amount in words (second line)", layout.words2],
    ["Amount in figures", layout.figures],
    ["A/c payee", layout.acPayee],
    ["Signature", layout.signature],
  ];
  for (const [name, f] of fields) {
    if (f.width !== undefined && !within(f.width, CHEQUE_LIMITS.fieldWidth))
      problems.push(`${name}: width must be 20 to 230 mm.`);
    if (
      !Number.isFinite(f.x) ||
      !Number.isFinite(f.y) ||
      f.x < 0 ||
      f.y < 0 ||
      f.x + (f.width ?? 0) > layout.width ||
      f.y > layout.height
    )
      problems.push(`${name} is outside the cheque.`);
  }
  return problems;
}

/**
 * Split the amount in words over the two lines by their widths. Characters are
 * taken as about half the type size wide (Arial averages less), which suits the printed font.
 */
export function splitChequeWords(
  words: string,
  layout: Pick<ChequeLayout, "words" | "words2" | "fontSize">,
): [string, string] {
  const charMm = layout.fontSize * 0.3528 * 0.5;
  const first = Math.max(Math.floor(layout.words.width / charMm), 10);
  if (words.length <= first) return [words, ""];
  const cut = words.lastIndexOf(" ", first);
  const at = cut > 0 ? cut : first;
  return [words.slice(0, at).trim(), words.slice(at).trim()];
}

export interface ChequeInput {
  layout: ChequeLayout;
  payee: string;
  amount: Paise;
  /** YYYY-MM-DD */
  date: string;
  firmName: string;
  /** Override the layout's A/c payee switch for this cheque. */
  acPayee?: boolean;
  /** Draw the leaf outline and field guides (alignment test on plain paper). */
  test?: boolean;
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const mm = (n: number) => `${Math.round(n * 10) / 10}mm`;

/** The cheque as a page the size of the leaf, ready for the printer. */
export function chequeHtml(input: ChequeInput): string {
  const l = input.layout;
  const [line1, line2] = splitChequeWords(amountInWords(input.amount), l);
  const [y, m, d] = input.date.split("-");
  const digits = `${d}${m}${y}`.split("");
  const guide = input.test ? " guide" : "";
  const at = (p: ChequePoint, extra = "") =>
    `style="left:${mm(p.x)};top:${mm(p.y)};${extra}"`;
  const acPayee = input.acPayee ?? l.acPayee.show;
  const fields = [
    ...digits.map(
      (digit, i) =>
        `<div class="f box${guide}" ${at({ x: l.date.x + i * l.date.gap, y: l.date.y }, `width:${mm(l.date.gap)}`)}>${esc(digit)}</div>`,
    ),
    `<div class="f${guide}" ${at(l.payee, `width:${mm(l.payee.width)}`)}>${esc(input.payee)}</div>`,
    `<div class="f${guide}" ${at(l.words, `width:${mm(l.words.width)}`)}>${esc(line1)}</div>`,
    `<div class="f${guide}" ${at(l.words2, `width:${mm(l.words2.width)}`)}>${esc(line2) || (input.test ? "&nbsp;" : "")}</div>`,
    `<div class="f fig${guide}" ${at(l.figures)}>**${esc(formatAmount(input.amount))}/-</div>`,
    acPayee
      ? `<div class="crossing" ${at(l.acPayee)}><span>A/c Payee Only</span></div>`
      : "",
    l.signature.show
      ? `<div class="f sign${guide}" ${at(l.signature)}>For ${esc(input.firmName)}</div>`
      : "",
  ].join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cheque</title><style>
  @page { size: ${mm(l.width)} ${mm(l.height)}; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: white; }
  .leaf { position: relative; width: ${mm(l.width)}; height: ${mm(l.height)}; overflow: hidden; font: 600 ${l.fontSize}pt Arial, sans-serif; color: #000; ${input.test ? "border: 0.3mm dashed #7a8a80;" : ""} }
  .f { position: absolute; white-space: nowrap; line-height: 1.2; }
  .box { text-align: center; }
  .guide { outline: 0.2mm dotted #3b82f6; color: #1e3a8a; }
  .fig { letter-spacing: 0.2mm; }
  .sign { font-size: ${Math.max(l.fontSize - 2, 7)}pt; }
  .crossing { position: absolute; width: 34mm; height: 9mm; border-top: 0.4mm solid #000; border-bottom: 0.4mm solid #000; transform: rotate(-20deg); transform-origin: left top; display: flex; align-items: center; justify-content: center; font-size: ${Math.max(l.fontSize - 3, 7)}pt; }
  .note { position: absolute; left: 4mm; bottom: 2mm; font: 7pt Arial, sans-serif; color: #7a8a80; }
  </style></head><body><div class="leaf">${fields}${input.test ? `<div class="note">Test print ${mm(l.width)} × ${mm(l.height)}: hold against a cheque leaf and adjust the positions.</div>` : ""}</div></body></html>`;
}
