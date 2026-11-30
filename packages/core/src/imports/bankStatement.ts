/**
 * Bank statement import and matching (doc 37, T45).
 *
 * A statement (CSV or Excel, as the bank exports it) is read into lines:
 * date, narration, reference, money out (debit), money in (credit) and the
 * balance. Columns are found from the header row (the usual headers of HDFC,
 * SBI, ICICI, Axis, Kotak and most other Indian banks are known) and can be
 * changed by hand. Lines are matched to the books' entries on that bank
 * account: same amount and direction, a date within a few days, and a
 * cheque / reference number when both have one.
 */
import { bankReconciliation } from "../accounting/reconcile";
import { daysBetween } from "../dates";
import type { Ledger, Party, Voucher } from "../types";
import { foldName, importDate, importPaise } from "./table";

export const STATEMENT_FIELDS = [
  "date",
  "narration",
  "reference",
  "debit",
  "credit",
  "amount",
  "drcr",
  "balance",
] as const;
export type StatementField = (typeof STATEMENT_FIELDS)[number];

export const STATEMENT_FIELD_LABELS: Record<StatementField, string> = {
  date: "Date",
  narration: "Narration",
  reference: "Cheque / ref no",
  debit: "Withdrawal (Dr)",
  credit: "Deposit (Cr)",
  amount: "Amount (one column)",
  drcr: "Dr / Cr column",
  balance: "Balance",
};

/** Header words each bank uses; the first that fits a column wins. */
const HEADER_WORDS: Record<StatementField, string[]> = {
  date: [
    "date",
    "txn date",
    "tran date",
    "transaction date",
    "posting date",
    "trans date",
    "value date",
    "value dt",
  ],
  narration: [
    "narration",
    "description",
    "particulars",
    "transaction remarks",
    "remarks",
    "details",
    "transaction details",
  ],
  reference: [
    "chq./ref.no.",
    "chq/ref no",
    "chq / ref no",
    "chq/ref number",
    "ref no./cheque no.",
    "ref no/cheque no",
    "cheque no",
    "cheque number",
    "chq no",
    "chqno",
    "ref no",
    "reference",
    "reference no",
    "utr",
  ],
  debit: [
    "withdrawal amt.",
    "withdrawal amt",
    "withdrawal amount (inr )",
    "withdrawal amount (inr)",
    "withdrawal amount",
    "withdrawal (dr)",
    "withdrawals",
    "withdrawal",
    "debit",
    "debit amount",
    "debit (inr)",
    "dr",
    "dr amount",
  ],
  credit: [
    "deposit amt.",
    "deposit amt",
    "deposit amount (inr )",
    "deposit amount (inr)",
    "deposit amount",
    "deposit (cr)",
    "deposits",
    "deposit",
    "credit",
    "credit amount",
    "credit (inr)",
    "cr",
    "cr amount",
  ],
  amount: ["amount", "transaction amount", "amount (inr)", "txn amount"],
  drcr: ["dr/cr", "cr/dr", "dr / cr", "debit/credit", "type"],
  balance: [
    "closing balance",
    "balance",
    "balance (inr )",
    "balance (inr)",
    "bal",
    "available balance",
    "running balance",
  ],
};

export const KNOWN_BANKS = [
  "HDFC",
  "SBI",
  "ICICI",
  "Axis",
  "Kotak",
  "others with Dr/Cr or Amount columns",
];

/** Column per field (0-based), and the row the header is on (0-based). */
export interface StatementMapping {
  headerRow: number;
  columns: Partial<Record<StatementField, number>>;
}

function fieldOf(header: string): StatementField | undefined {
  const h = foldName(header).replace(/\s*\.\s*$/, ".");
  for (const field of STATEMENT_FIELDS)
    if (
      HEADER_WORDS[field].some(
        (w) => foldName(w) === h || foldName(w) === h.replace(/\.$/, ""),
      )
    )
      return field;
  return undefined;
}

function mappingFor(header: string[], headerRow: number): StatementMapping {
  const columns: StatementMapping["columns"] = {};
  header.forEach((cell, i) => {
    const field = fieldOf(cell);
    // Keep the first date column (transaction date comes before value date).
    if (field && columns[field] === undefined) columns[field] = i;
  });
  return { headerRow, columns };
}

/** Problems with a mapping, in words; empty when it can be read. */
export function mappingProblem(mapping: StatementMapping) {
  const c = mapping.columns;
  if (c.date === undefined) return "Pick the date column.";
  const split = c.debit !== undefined || c.credit !== undefined;
  if (!split && c.amount === undefined)
    return "Pick the withdrawal and deposit columns, or one amount column.";
  return "";
}

/** Find the header row (banks put a few lines of account details above it). */
export function guessStatementMapping(table: string[][]): StatementMapping {
  let best: StatementMapping = { headerRow: 0, columns: {} };
  let bestScore = -1;
  table.slice(0, 40).forEach((row, index) => {
    const mapping = mappingFor(row, index);
    const score =
      Object.keys(mapping.columns).length + (mappingProblem(mapping) ? 0 : 10);
    if (score > bestScore) {
      best = mapping;
      bestScore = score;
    }
  });
  return best;
}

export interface BankStatementLine {
  /** Row in the file, counting from 1. */
  lineNo: number;
  date: string;
  narration: string;
  reference: string;
  /** Money out, paise. */
  debit: number;
  /** Money in, paise. */
  credit: number;
  balance: number | null;
}

/** An amount cell as banks write it: 1,250.00, 1250.00 Cr, (500.00), -500. */
function signedAmount(value: string): { paise: number; sign: 1 | -1 } | null {
  let text = value.trim();
  if (!text || text === "-") return { paise: 0, sign: 1 };
  let sign: 1 | -1 = 1;
  const suffix = /\s*(cr|dr)\.?$/i.exec(text);
  if (suffix) {
    sign = (suffix[1] ?? "").toLowerCase() === "dr" ? -1 : 1;
    text = text.slice(0, suffix.index);
  }
  if (/^\(.*\)$/.test(text)) {
    sign = -1;
    text = text.slice(1, -1);
  }
  if (text.startsWith("-")) {
    sign = -1;
    text = text.slice(1);
  } else if (text.startsWith("+")) text = text.slice(1);
  const paise = importPaise(text);
  return paise === null ? null : { paise, sign };
}

export interface StatementRead {
  lines: BankStatementLine[];
  /** Rows with a date that could not be read; rows without a date are skipped. */
  problems: { row: number; message: string }[];
  skipped: number;
}

export function readStatement(
  table: string[][],
  mapping: StatementMapping,
): StatementRead {
  const c = mapping.columns;
  const get = (row: string[], field: StatementField) => {
    const at = c[field];
    return at === undefined ? "" : (row[at] ?? "").trim();
  };
  const lines: BankStatementLine[] = [];
  const problems: StatementRead["problems"] = [];
  let skipped = 0;
  table.forEach((row, index) => {
    if (index <= mapping.headerRow) return;
    const rowNo = index + 1;
    const date = importDate(get(row, "date"));
    if (!date) {
      skipped++;
      return;
    }
    let debit = 0;
    let credit = 0;
    if (c.debit !== undefined || c.credit !== undefined) {
      const out = signedAmount(get(row, "debit"));
      const into = signedAmount(get(row, "credit"));
      if (!out || !into) {
        problems.push({
          row: rowNo,
          message: "The withdrawal or deposit isn't an amount.",
        });
        return;
      }
      debit = out.paise;
      credit = into.paise;
    } else {
      const amount = signedAmount(get(row, "amount"));
      if (!amount) {
        problems.push({ row: rowNo, message: "The amount isn't an amount." });
        return;
      }
      const drcr = foldName(get(row, "drcr"));
      const outward = drcr
        ? /^(dr|d|debit|withdrawal)/.test(drcr)
        : amount.sign < 0;
      if (outward) debit = amount.paise;
      else credit = amount.paise;
    }
    if (debit > 0 && credit > 0) {
      problems.push({
        row: rowNo,
        message: "A line has both a withdrawal and a deposit.",
      });
      return;
    }
    if (debit === 0 && credit === 0) {
      skipped++;
      return;
    }
    const balanceCell = get(row, "balance");
    const balance = balanceCell ? signedAmount(balanceCell) : null;
    lines.push({
      lineNo: rowNo,
      date,
      narration: get(row, "narration").replace(/\s+/g, " ").slice(0, 300),
      reference: get(row, "reference")
        .replace(/^0+(?=\d)/, "")
        .slice(0, 60),
      debit,
      credit,
      balance: balance ? balance.paise * balance.sign : null,
    });
  });
  return { lines, problems, skipped };
}

/**
 * The same line in two overlapping statements: its fields, plus how many
 * identical lines came before it in the file (two ₹100 charges on one day are
 * two lines).
 */
export function statementFingerprints(lines: BankStatementLine[]) {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = [
      l.date,
      l.debit,
      l.credit,
      l.balance ?? "",
      foldName(l.narration),
      l.reference,
    ].join("|");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/** A books entry on the bank account a line could be. */
export interface MatchCandidate {
  voucherId: string;
  number: string;
  type: string;
  date: string;
  /** + into the bank, − out of it. */
  amount: number;
  reference?: string;
  label: string;
  clearedOn?: string;
}

export interface MatchableLine {
  id: string;
  date: string;
  debit: number;
  credit: number;
  reference: string;
  narration: string;
  status: "open" | "matched" | "ignored";
  voucherId?: string | null;
}

export const MATCH_WINDOW_DAYS = 5;

const token = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Does the line carry the entry's cheque / reference number? */
export function referenceMatches(
  line: Pick<MatchableLine, "reference" | "narration">,
  reference?: string,
) {
  const ref = token(reference ?? "").replace(/^0+/, "");
  if (ref.length < 4) return false;
  const own = token(line.reference).replace(/^0+/, "");
  return own === ref || token(line.narration).includes(ref);
}

/**
 * Suggested entry for each open line: same amount and direction, not yet
 * cleared, not taken by another line, date within `windowDays`. A matching
 * reference wins; then the nearest date. Each entry is suggested once.
 */
export function suggestMatches(
  lines: MatchableLine[],
  candidates: MatchCandidate[],
  windowDays = MATCH_WINDOW_DAYS,
): Map<string, string> {
  const taken = new Set(
    lines
      .filter((l) => l.status === "matched" && l.voucherId)
      .map((l) => l.voucherId as string),
  );
  const free = candidates.filter(
    (c) => !c.clearedOn && !taken.has(c.voucherId),
  );
  const pairs: { line: string; voucher: string; score: number }[] = [];
  for (const line of lines) {
    if (line.status !== "open") continue;
    const amount = line.credit - line.debit;
    for (const c of free) {
      if (c.amount !== amount) continue;
      const gap = Math.abs(daysBetween(c.date, line.date));
      if (gap > windowDays) continue;
      pairs.push({
        line: line.id,
        voucher: c.voucherId,
        score:
          (referenceMatches(line, c.reference) ? 1000 : 0) -
          gap * 10 -
          (line.date < c.date ? 1 : 0),
      });
    }
  }
  pairs.sort(
    (a, b) =>
      b.score - a.score ||
      a.line.localeCompare(b.line) ||
      a.voucher.localeCompare(b.voucher),
  );
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const p of pairs) {
    if (out.has(p.line) || used.has(p.voucher)) continue;
    out.set(p.line, p.voucher);
    used.add(p.voucher);
  }
  return out;
}

/** Which entry types a line can become: money in → receipt; out → payment or expense. */
export function statementEntryTypes(
  line: Pick<BankStatementLine, "debit" | "credit">,
) {
  return line.credit > 0
    ? (["receipt", "contra"] as const)
    : (["payment", "expense", "contra"] as const);
}

/** A party whose name appears in the narration (NEFT-RAJESH TRADERS-…), longest first. */
export function guessParty<T extends { id: string; name: string }>(
  narration: string,
  parties: T[],
): T | undefined {
  const text = ` ${foldName(narration).replace(/[^a-z0-9]+/g, " ")} `;
  let best: T | undefined;
  let bestLength = 0;
  for (const p of parties) {
    const name = foldName(p.name)
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (name.length < 4) continue;
    if (text.includes(` ${name} `) && name.length > bestLength) {
      best = p;
      bestLength = name.length;
    }
  }
  return best;
}

/** Every entry on the bank account, as match candidates (newest first). */
export function bankCandidates(
  ledger: Ledger,
  vouchers: Voucher[],
  parties: Pick<Party, "id" | "name">[],
  asOf = "9999-12-31",
): MatchCandidate[] {
  const names = new Map(parties.map((p) => [p.id, p.name]));
  return bankReconciliation(ledger, vouchers, asOf).entries.map((e) => ({
    voucherId: e.voucher.id,
    number: e.voucher.number,
    type: e.voucher.type,
    date: e.voucher.date,
    amount: e.amount,
    reference: e.voucher.reference,
    label:
      (e.voucher.partyId && names.get(e.voucher.partyId)) ||
      e.voucher.expenseHead ||
      e.voucher.narration ||
      e.voucher.type,
    clearedOn: e.clearedOn,
  }));
}
