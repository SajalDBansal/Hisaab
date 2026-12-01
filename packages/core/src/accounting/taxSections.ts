/**
 * TDS and TCS sections (doc 37, T28/T29): the firm's editable master of
 * sections, rates and thresholds, TDS a customer deducts from a receipt
 * (TDS receivable) and TCS collected on a sale (TCS payable).
 *
 * Income-tax, not GST: TCS is added to the bill after GST and never enters
 * the taxable value or the GST returns.
 */
import type { Paise } from "../types";
import { calcTds, TDS_SECTIONS } from "./tds";

export type TaxSectionKind = "tds" | "tcs";

export interface TaxSection {
  kind: TaxSectionKind;
  /** Section code, e.g. 194C or 206C(1H); also the ledger name. */
  section: string;
  label: string;
  /** Default rate in percent; can be changed on each entry. */
  rate: number;
  /** When the section applies, as a note (e.g. "Above ₹50 lakh a year"). */
  threshold: string;
  /** Switched-off sections stay on saved entries but are not offered. */
  active: boolean;
}

const TDS_THRESHOLDS: Record<string, string> = {
  "194C": "₹30,000 a bill or ₹1,00,000 a year; 1% for individuals and HUFs",
  "194J": "₹50,000 a year; 2% for technical services",
  "194I": "₹50,000 a month; 2% for plant and machinery",
  "194H": "₹20,000 a year",
  "194Q":
    "Purchases above ₹50 lakh a year from one seller (buyer turnover above ₹10 crore)",
};

/** Common sections as of FY 2026-27; check the current rates and edit them. */
export const DEFAULT_TAX_SECTIONS: TaxSection[] = [
  ...TDS_SECTIONS.map((s) => ({
    kind: "tds" as const,
    section: s.section,
    label: s.label,
    rate: s.rate,
    threshold: TDS_THRESHOLDS[s.section] ?? "",
    active: true,
  })),
  {
    kind: "tds",
    section: "194A",
    label: "Interest other than on securities",
    rate: 10,
    threshold: "₹10,000 a year (₹50,000 for banks)",
    active: true,
  },
  {
    kind: "tcs",
    section: "206C(1)",
    label: "Sale of scrap",
    rate: 1,
    threshold: "Any amount",
    active: true,
  },
  {
    kind: "tcs",
    section: "206C(1F)",
    label: "Sale of a motor vehicle",
    rate: 1,
    threshold: "Vehicle value above ₹10 lakh",
    active: true,
  },
  {
    kind: "tcs",
    section: "206C(1H)",
    label: "Sale of goods",
    rate: 0.1,
    threshold:
      "Receipts above ₹50 lakh a year from one buyer; omitted from 1 Apr 2025, kept for earlier sales",
    active: false,
  },
];

/** The firm's master: what it saved, else the common sections. */
export function firmTaxSections(saved?: TaxSection[] | null): TaxSection[] {
  return saved?.length ? saved : DEFAULT_TAX_SECTIONS;
}

/** Active sections of one kind, for the entry screens. */
export const activeSections = (sections: TaxSection[], kind: TaxSectionKind) =>
  sections.filter((s) => s.kind === kind && s.active);

/** Why a master can't be saved, or null. */
export function taxSectionsProblem(sections: TaxSection[]): string | null {
  const seen = new Set<string>();
  for (const s of sections) {
    const code = s.section.trim();
    if (!/^[0-9A-Za-z()\-.]{2,20}$/.test(code))
      return `Use letters, numbers and brackets for the section code (${code || "blank"}).`;
    if (!s.label.trim()) return `Name section ${code}.`;
    if (!Number.isFinite(s.rate) || s.rate < 0 || s.rate > 100)
      return `Use a rate from 0 to 100% for ${code}.`;
    const key = `${s.kind}:${code.toUpperCase()}`;
    if (seen.has(key))
      return `${code} is listed twice under ${s.kind.toUpperCase()}.`;
    seen.add(key);
  }
  return null;
}

/** TCS collected on a sale. `amount` in paise; `rate` in percent. */
export interface TcsCollection {
  section: string;
  rate: number;
  amount: Paise;
}

/**
 * TCS on a bill: worked out on the bill total including GST (the sale
 * consideration), rounded to the rupee like TDS. Added after GST.
 */
export function calcTcs(billTotal: Paise, ratePercent: number): Paise {
  return calcTds(billTotal, ratePercent);
}

/** The TCS for a sale from what the form sent; none when no section or no amount. */
export function tcsFor(
  billTotal: Paise,
  input?: { section: string; rate: number } | null,
): TcsCollection | undefined {
  if (!input?.section) return undefined;
  const amount = calcTcs(billTotal, input.rate);
  return amount > 0
    ? { section: input.section, rate: input.rate, amount }
    : undefined;
}
