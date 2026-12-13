/**
 * Bulk entries and transaction import (doc 37, T44/T68).
 *
 * A sheet (CSV, Excel or the in-app grid) becomes, row by row, exactly the
 * input the single-entry screens send (NewInvoiceInput, NewMoneyInput,
 * NewExpenseInput, NewJournalInput). Names in the sheet (party, account, item)
 * are looked up in the firm's own masters; nothing is created on the fly.
 * Sales, purchases and journals take one row per line and group lines by
 * `ref`; receipts, payments and expenses are one row each.
 */
import {
  foldName,
  importDate,
  importPaise,
  tableCsv,
  tableXlsx,
} from "./table";

export const ENTRY_IMPORT_KINDS = [
  "sale",
  "purchase",
  "receipt",
  "payment",
  "expense",
  "journal",
] as const;
export type EntryImportKind = (typeof ENTRY_IMPORT_KINDS)[number];

export const ENTRY_IMPORT_LABELS: Record<EntryImportKind, string> = {
  sale: "Sales",
  purchase: "Purchases",
  receipt: "Receipts",
  payment: "Payments",
  expense: "Expenses",
  journal: "Journals",
};

export const MAX_ENTRY_IMPORT_ROWS = 500;

interface Column {
  key: string;
  label: string;
  required?: boolean;
  aliases?: string[];
}

const PARTY_ALIASES = ["customer", "supplier", "party name", "name"];
const ACCOUNT_ALIASES = [
  "cash/bank",
  "ledger",
  "bank",
  "paid from",
  "received in",
];

export const ENTRY_IMPORT_COLUMNS: Record<EntryImportKind, Column[]> = {
  sale: [
    {
      key: "ref",
      label: "ref",
      required: true,
      aliases: ["bill", "bill ref", "invoice"],
    },
    { key: "date", label: "date", required: true },
    { key: "party", label: "party", required: true, aliases: PARTY_ALIASES },
    {
      key: "item",
      label: "item",
      required: true,
      aliases: ["item name", "product"],
    },
    { key: "qty", label: "qty", required: true, aliases: ["quantity"] },
    { key: "rate", label: "rate", required: true, aliases: ["price"] },
    { key: "gstRate", label: "gstRate", aliases: ["gst", "gst %", "gst rate"] },
    {
      key: "discount",
      label: "discount%",
      aliases: ["discount", "disc%", "disc"],
    },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
  purchase: [
    { key: "ref", label: "ref", required: true, aliases: ["bill", "bill ref"] },
    { key: "date", label: "date", required: true },
    { key: "party", label: "party", required: true, aliases: PARTY_ALIASES },
    {
      key: "billNo",
      label: "supplierBillNo",
      aliases: ["supplier bill no", "bill no", "invoice no"],
    },
    {
      key: "item",
      label: "item",
      required: true,
      aliases: ["item name", "product"],
    },
    { key: "qty", label: "qty", required: true, aliases: ["quantity"] },
    { key: "rate", label: "rate", required: true, aliases: ["price"] },
    { key: "gstRate", label: "gstRate", aliases: ["gst", "gst %", "gst rate"] },
    {
      key: "discount",
      label: "discount%",
      aliases: ["discount", "disc%", "disc"],
    },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
  receipt: [
    { key: "date", label: "date", required: true },
    { key: "party", label: "party", required: true, aliases: PARTY_ALIASES },
    { key: "amount", label: "amount", required: true },
    { key: "mode", label: "mode", aliases: ["payment mode"] },
    { key: "account", label: "account", aliases: ACCOUNT_ALIASES },
    {
      key: "reference",
      label: "reference",
      aliases: ["ref", "cheque no", "utr"],
    },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
  payment: [
    { key: "date", label: "date", required: true },
    { key: "party", label: "party", required: true, aliases: PARTY_ALIASES },
    { key: "amount", label: "amount", required: true },
    { key: "mode", label: "mode", aliases: ["payment mode"] },
    { key: "account", label: "account", aliases: ACCOUNT_ALIASES },
    {
      key: "reference",
      label: "reference",
      aliases: ["ref", "cheque no", "utr"],
    },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
  expense: [
    { key: "date", label: "date", required: true },
    {
      key: "head",
      label: "head",
      required: true,
      aliases: ["expense", "expense head", "spent on"],
    },
    { key: "amount", label: "amount", required: true },
    { key: "mode", label: "mode", aliases: ["payment mode"] },
    { key: "account", label: "account", aliases: ACCOUNT_ALIASES },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
  journal: [
    { key: "ref", label: "ref", required: true, aliases: ["entry", "voucher"] },
    { key: "date", label: "date", required: true },
    {
      key: "account",
      label: "account",
      required: true,
      aliases: ["ledger", "particulars"],
    },
    { key: "debit", label: "debit", aliases: ["dr"] },
    { key: "credit", label: "credit", aliases: ["cr"] },
    { key: "narration", label: "narration", aliases: ["note", "remarks"] },
  ],
};

/** The firm's masters the sheet's names are looked up in. */
export interface EntryImportLookup {
  parties: { id: string; name: string; type: "customer" | "supplier" }[];
  ledgers: {
    id: string;
    name: string;
    shortName?: string;
    kind: "cash" | "bank";
  }[];
  items: { id: string; name: string; code?: string; gstRate: number }[];
  accounts?: { id: string; name: string }[];
}

export interface EntryImportProblem {
  row: number;
  field: string;
  message: string;
}

/** One entry to make: one row, or the rows of one `ref`. Row numbers count the header as 1. */
export interface EntryImportGroup {
  key: string;
  rows: number[];
  type: EntryImportKind;
  date?: string;
  amount?: number;
  label: string;
  input?: Record<string, unknown>;
  problem?: EntryImportProblem;
}

export interface EntryImportPlan {
  kind: EntryImportKind;
  groups: EntryImportGroup[];
  /** A problem with the whole sheet (missing column, too many rows). */
  problem?: string;
}

class RowProblem extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** Column positions by key, from the header (any order, case and spacing). */
export function entryImportHeader(kind: EntryImportKind, header: string[]) {
  const positions: Record<string, number> = {};
  const folded = header.map((h) => foldName(h).replace(/[_*]/g, " ").trim());
  for (const column of ENTRY_IMPORT_COLUMNS[kind]) {
    const names = [column.label, column.key, ...(column.aliases ?? [])].map(
      (n) => foldName(n),
    );
    const at = folded.findIndex((h) => names.includes(h));
    if (at >= 0) positions[column.key] = at;
  }
  const missing = ENTRY_IMPORT_COLUMNS[kind]
    .filter((c) => c.required && positions[c.key] === undefined)
    .map((c) => c.label);
  return { positions, missing };
}

export function entryImportTemplate(kind: EntryImportKind) {
  const header = ENTRY_IMPORT_COLUMNS[kind].map((c) => c.label);
  return {
    csvName: `hisaab-${kind}-import.csv`,
    xlsxName: `hisaab-${kind}-import.xlsx`,
    header,
    csv: tableCsv([header]),
    xlsx: () => tableXlsx(ENTRY_IMPORT_LABELS[kind], [header]),
  };
}

function finder<T extends { id: string; name: string }>(
  rows: T[],
  what: string,
  field: string,
  prefer?: (row: T) => boolean,
  extraNames?: (row: T) => (string | undefined)[],
) {
  const index = new Map<string, T[]>();
  for (const row of rows)
    for (const name of [row.name, ...(extraNames?.(row) ?? [])]) {
      if (!name) continue;
      const key = foldName(name);
      const list = index.get(key) ?? [];
      if (!list.includes(row)) list.push(row);
      index.set(key, list);
    }
  return (name: string) => {
    let found = index.get(foldName(name)) ?? [];
    if (found.length > 1 && prefer) {
      const preferred = found.filter(prefer);
      if (preferred.length) found = preferred;
    }
    if (found.length === 1) return found[0] as T;
    if (!found.length)
      throw new RowProblem(
        field,
        `No ${what} named "${name}". Add it first or fix the name.`,
      );
    throw new RowProblem(
      field,
      `More than one ${what} is named "${name}". Rename one first.`,
    );
  };
}

type Mode = "cash" | "upi" | "bank" | "cheque" | "card";
const MODE_WORDS: Record<string, Mode> = {
  cash: "cash",
  upi: "upi",
  bank: "bank",
  neft: "bank",
  rtgs: "bank",
  imps: "bank",
  "bank transfer": "bank",
  transfer: "bank",
  cheque: "cheque",
  check: "cheque",
  chq: "cheque",
  card: "card",
};

const CASH_WORDS = ["cash", "cash in hand", "cash-in-hand"];

const BUILT_IN_ACCOUNTS: Record<string, string> = {
  capital: "capital",
  "capital account": "capital",
  drawings: "drawings",
  sales: "sales",
  "sales account": "sales",
  "sales accounts": "sales",
  purchase: "purchase",
  purchases: "purchase",
  "purchase account": "purchase",
  "purchase accounts": "purchase",
  "sales returns": "sales-return",
  "sales return": "sales-return",
  "purchase returns": "purchase-return",
  "purchase return": "purchase-return",
  "round off": "round-off",
  "round-off": "round-off",
};

function quantity(value: string, field: string) {
  const text = value.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0)
    throw new RowProblem(
      field,
      "Enter a quantity more than 0, with at most 3 decimals.",
    );
  return Number(text);
}

function money(value: string, field: string, optional = false) {
  if (optional && value.trim() === "") return 0;
  const paise = importPaise(value);
  if (paise === null)
    throw new RowProblem(
      field,
      "Enter an amount in rupees, like 1250 or 1,250.50.",
    );
  return paise;
}

/** Turn a sheet into the entries it describes; nothing is saved here. */
export function prepareEntryImport(
  kind: EntryImportKind,
  table: string[][],
  lookup: EntryImportLookup,
): EntryImportPlan {
  const [header = [], ...body] = table;
  const { positions, missing } = entryImportHeader(kind, header);
  if (!header.length)
    return { kind, groups: [], problem: "The sheet is empty." };
  if (missing.length)
    return {
      kind,
      groups: [],
      problem: `Add the column${missing.length > 1 ? "s" : ""} ${missing.join(", ")} to the first row. Download the template to see the layout.`,
    };
  if (body.length === 0)
    return { kind, groups: [], problem: "The sheet has a header but no rows." };
  if (body.length > MAX_ENTRY_IMPORT_ROWS)
    return {
      kind,
      groups: [],
      problem: `Import at most ${MAX_ENTRY_IMPORT_ROWS} rows at once.`,
    };
  const cell = (row: string[], key: string) => {
    const at = positions[key];
    return at === undefined ? "" : (row[at] ?? "").trim();
  };
  const wantType =
    kind === "sale" ? "customer" : kind === "purchase" ? "supplier" : undefined;
  const findParty = finder(
    lookup.parties,
    "customer or supplier",
    "party",
    (p) =>
      wantType
        ? p.type === wantType
        : kind === "receipt"
          ? p.type === "customer"
          : p.type === "supplier",
  );
  const findLedger = finder(
    lookup.ledgers,
    "cash or bank account",
    "account",
    undefined,
    (l) => [l.shortName],
  );
  const findItem = finder(lookup.items, "item", "item", undefined, (i) => [
    i.code,
  ]);
  const cashLedgers = lookup.ledgers.filter((l) => l.kind === "cash");

  const date = (row: string[]) => {
    const value = cell(row, "date");
    const iso = importDate(value);
    if (!iso)
      throw new RowProblem(
        "date",
        value
          ? `"${value}" isn't a date. Use 2026-04-05 or 05-04-2026.`
          : "Enter the date.",
      );
    return iso;
  };
  const required = (row: string[], key: string, message: string) => {
    const value = cell(row, key);
    if (!value) throw new RowProblem(key, message);
    return value;
  };
  const payment = (row: string[]) => {
    const modeText = foldName(cell(row, "mode"));
    let mode: Mode | undefined = modeText ? MODE_WORDS[modeText] : undefined;
    if (modeText && !mode)
      throw new RowProblem(
        "mode",
        "Use cash, upi, bank, cheque or card for the mode.",
      );
    const accountName = cell(row, "account");
    let ledger = accountName ? findLedger(accountName) : undefined;
    if (!ledger) {
      if (mode && mode !== "cash")
        throw new RowProblem(
          "account",
          "Name the bank account the money went through.",
        );
      if (cashLedgers.length !== 1)
        throw new RowProblem("account", "Name the cash or bank account.");
      ledger = cashLedgers[0];
    }
    if (!ledger)
      throw new RowProblem("account", "Name the cash or bank account.");
    mode ??= ledger.kind === "cash" ? "cash" : "bank";
    if (mode === "cash" && ledger.kind !== "cash")
      throw new RowProblem(
        "mode",
        `${ledger.name} is a bank account; use bank, upi, cheque or card.`,
      );
    if (mode !== "cash" && ledger.kind === "cash")
      throw new RowProblem(
        "mode",
        `${ledger.name} is cash; use cash as the mode.`,
      );
    return { mode, ledgerId: ledger.id };
  };
  const narration = (row: string[]) => cell(row, "narration") || undefined;
  const journalAccount = (name: string) => {
    const folded = foldName(name);
    const builtIn = BUILT_IN_ACCOUNTS[folded];
    if (builtIn) return { account: builtIn, name };
    const prefixed =
      /^(expense|income|asset|provision)\s*:\s*(\S.{0,149})$/i.exec(
        name.trim(),
      );
    if (prefixed)
      return {
        account: `${(prefixed[1] ?? "").toLowerCase()}:${(prefixed[2] ?? "").trim()}`,
        name: (prefixed[2] ?? "").trim(),
      };
    const matches: { account: string; name: string }[] = [];
    for (const p of lookup.parties)
      if (foldName(p.name) === folded)
        matches.push({ account: `party:${p.id}`, name: p.name });
    for (const l of lookup.ledgers)
      if (foldName(l.name) === folded)
        matches.push({ account: `ledger:${l.id}`, name: l.name });
    for (const a of lookup.accounts ?? [])
      if (foldName(a.name) === folded)
        matches.push({ account: `account:${a.id}`, name: a.name });
    // "Cash" is the firm's cash account when it has only one.
    const cash = cashLedgers.length === 1 ? cashLedgers[0] : undefined;
    if (!matches.length && cash && CASH_WORDS.includes(folded))
      matches.push({ account: `ledger:${cash.id}`, name: cash.name });
    if (matches.length === 1)
      return matches[0] as { account: string; name: string };
    if (matches.length > 1)
      throw new RowProblem(
        "account",
        `More than one account is named "${name}". Rename one first.`,
      );
    throw new RowProblem(
      "account",
      `No account named "${name}". Use a party, cash or bank account, Capital, Drawings, or Expense: Rent.`,
    );
  };

  const groups: EntryImportGroup[] = [];
  const fail = (group: EntryImportGroup, row: number, error: unknown) => {
    if (group.problem) return;
    group.problem = {
      row,
      field: error instanceof RowProblem ? error.field : "row",
      message:
        error instanceof Error ? error.message : "This row could not be read.",
    };
    delete group.input;
  };

  if (kind === "receipt" || kind === "payment" || kind === "expense") {
    body.forEach((row, i) => {
      const rowNo = i + 2;
      const group: EntryImportGroup = {
        key: `row:${rowNo}`,
        rows: [rowNo],
        type: kind,
        label: "",
      };
      groups.push(group);
      try {
        const amount = money(
          required(row, "amount", "Enter the amount."),
          "amount",
        );
        if (amount <= 0)
          throw new RowProblem("amount", "Enter an amount more than 0.");
        group.date = date(row);
        group.amount = amount;
        const how = payment(row);
        if (kind === "expense") {
          const head = required(
            row,
            "head",
            "Enter what it was spent on, like Rent.",
          );
          group.label = head;
          group.input = {
            date: group.date,
            expenseHead: head,
            amount,
            ...how,
            narration: narration(row),
          };
        } else {
          const party = findParty(
            required(row, "party", "Enter the customer or supplier."),
          );
          group.label = party.name;
          group.input = {
            partyId: party.id,
            date: group.date,
            amount,
            ...how,
            reference: cell(row, "reference") || undefined,
            allocations: [],
            narration: narration(row),
          };
        }
      } catch (error) {
        fail(group, rowNo, error);
      }
    });
    return { kind, groups };
  }

  // Sales, purchases and journals: rows grouped by ref, in first-seen order.
  const byRef = new Map<
    string,
    { group: EntryImportGroup; rows: { row: string[]; rowNo: number }[] }
  >();
  body.forEach((row, i) => {
    const rowNo = i + 2;
    const ref = cell(row, "ref");
    const key = ref ? `ref:${foldName(ref)}` : `row:${rowNo}`;
    let entry = byRef.get(key);
    if (!entry) {
      entry = { group: { key, rows: [], type: kind, label: ref }, rows: [] };
      byRef.set(key, entry);
      groups.push(entry.group);
    }
    entry.group.rows.push(rowNo);
    entry.rows.push({ row, rowNo });
  });
  for (const { group, rows } of byRef.values()) {
    let current = rows[0]?.rowNo ?? 0;
    try {
      const first = rows[0]?.row ?? [];
      if (!cell(first, "ref"))
        throw new RowProblem(
          "ref",
          "Enter a ref; rows with the same ref make one entry.",
        );
      group.date = date(first);
      for (const { row, rowNo } of rows) {
        current = rowNo;
        if (date(row) !== group.date)
          throw new RowProblem(
            "date",
            "Every row of one ref needs the same date.",
          );
      }
      if (kind === "journal") {
        const lines = rows.map(({ row, rowNo }) => {
          current = rowNo;
          const debit = money(cell(row, "debit"), "debit", true);
          const credit = money(cell(row, "credit"), "credit", true);
          if (debit > 0 === credit > 0)
            throw new RowProblem(
              "debit",
              "Enter either a debit or a credit on each line.",
            );
          const account = journalAccount(
            required(row, "account", "Enter the account."),
          );
          return { ...account, debit, credit };
        });
        current = rows[0]?.rowNo ?? 0;
        const debit = lines.reduce((s, l) => s + l.debit, 0);
        const credit = lines.reduce((s, l) => s + l.credit, 0);
        if (lines.length < 2)
          throw new RowProblem(
            "account",
            "A journal needs at least two lines with the same ref.",
          );
        if (debit !== credit)
          throw new RowProblem(
            "debit",
            `Debits (${debit / 100}) and credits (${credit / 100}) of this ref don't match.`,
          );
        group.amount = debit;
        group.input = {
          date: group.date,
          lines,
          narration: rows.map(({ row }) => narration(row)).find(Boolean),
        };
      } else {
        const partyName = required(first, "party", "Enter the party.");
        const party = findParty(partyName);
        if (party.type !== wantType)
          throw new RowProblem(
            "party",
            `${party.name} is a ${party.type}; a ${kind} needs a ${wantType}.`,
          );
        const lines = rows.map(({ row, rowNo }) => {
          current = rowNo;
          const name = cell(row, "party");
          if (name && foldName(name) !== foldName(partyName))
            throw new RowProblem(
              "party",
              "Every row of one ref needs the same party.",
            );
          const item = findItem(required(row, "item", "Enter the item."));
          const qty = quantity(
            required(row, "qty", "Enter the quantity."),
            "qty",
          );
          const rate = money(required(row, "rate", "Enter the rate."), "rate");
          if (rate <= 0)
            throw new RowProblem("rate", "Enter a rate more than 0.");
          const gstText = cell(row, "gstRate").replace(/%$/, "").trim();
          const gstRate = gstText === "" ? item.gstRate : Number(gstText);
          if (![0, 5, 18, 40].includes(gstRate))
            throw new RowProblem(
              "gstRate",
              "Use a GST rate of 0, 5, 18 or 40.",
            );
          const discText = cell(row, "discount").replace(/%$/, "").trim();
          const discountPercent =
            discText === "" ? undefined : Number(discText);
          if (
            discountPercent !== undefined &&
            (!/^\d+(\.\d{1,3})?$/.test(discText) || discountPercent > 100)
          )
            throw new RowProblem(
              "discount",
              "Use a discount from 0 to 100 percent.",
            );
          return {
            itemId: item.id,
            qty,
            rate,
            gstRate,
            ...(discountPercent ? { discountPercent } : {}),
          };
        });
        current = rows[0]?.rowNo ?? 0;
        group.label = `${cell(first, "ref")} · ${party.name}`;
        group.amount = lines.reduce(
          (s, l) => s + Math.round(l.qty * l.rate),
          0,
        );
        const billNo = rows.map(({ row }) => cell(row, "billNo")).find(Boolean);
        group.input = {
          partyId: party.id,
          date: group.date,
          lines,
          charges: [],
          ...(kind === "purchase" && billNo
            ? { supplierInvoiceNo: billNo }
            : {}),
          narration: rows.map(({ row }) => narration(row)).find(Boolean),
        };
      }
    } catch (error) {
      fail(group, current, error);
    }
  }
  return { kind, groups };
}

export type EntryImportRowStatus = "created" | "skipped" | "failed";

/** The per-row log as a CSV people can open in a spreadsheet. */
export function entryImportLogCsv(
  rows: {
    rows: number[];
    status: EntryImportRowStatus;
    label?: string;
    voucherNumber?: string | null;
    message?: string | null;
  }[],
) {
  return tableCsv([
    ["rows", "result", "entry", "number", "message"],
    ...rows.map((r) => [
      r.rows.join(" "),
      r.status === "created"
        ? "created"
        : r.status === "skipped"
          ? "already imported"
          : "not imported",
      r.label ?? "",
      r.voucherNumber ?? "",
      r.message ?? "",
    ]),
  ]);
}
