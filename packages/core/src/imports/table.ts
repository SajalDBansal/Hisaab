/**
 * Reading a spreadsheet into rows of text cells (doc 37, T44/T45/T68).
 *
 * CSV: a strict RFC 4180 reader (quoted fields, "" inside quotes, CRLF or LF,
 * an optional BOM); bad quoting is an error, never a guess.
 * Excel (.xlsx): the zip is opened with fflate (a small, well-known inflate
 * library that runs the same on the server, the web and phones) and the first
 * sheet's XML is read here: shared strings, inline strings, numbers and
 * booleans. Dates in Excel are numbers; date columns accept them (see
 * `importDate`). Formulas give their cached value.
 */
import { strFromU8, unzipSync } from "fflate";
import { storedZip } from "../reporting/xlsx";

export const MAX_TABLE_ROWS = 2001;
export const MAX_TABLE_COLUMNS = 30;
export const MAX_TABLE_CELL = 500;

export class TableError extends Error {}

function checkSize(rows: string[][]) {
  if (rows.length > MAX_TABLE_ROWS)
    throw new TableError(
      `Use at most ${MAX_TABLE_ROWS - 1} rows below the header.`,
    );
  for (const row of rows) {
    if (row.length > MAX_TABLE_COLUMNS)
      throw new TableError(`Use at most ${MAX_TABLE_COLUMNS} columns.`);
    if (row.some((cell) => cell.length > MAX_TABLE_CELL))
      throw new TableError(
        `Keep each cell to ${MAX_TABLE_CELL} characters or fewer.`,
      );
  }
  return rows;
}

/** Drop wholly blank rows and trailing blank cells. */
function tidy(rows: string[][]) {
  return rows
    .map((row) => {
      const out = row.map((cell) => cell.trim());
      while (out.length && out[out.length - 1] === "") out.pop();
      return out;
    })
    .filter((row) => row.length > 0);
}

export function parseCsvTable(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // eslint-disable-next-line no-control-regex -- binary files are refused, not read.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(source))
    throw new TableError("This is not a text CSV file.");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          const next = source[i + 1];
          if (
            next !== undefined &&
            next !== "," &&
            next !== "\n" &&
            next !== "\r"
          )
            throw new TableError(
              `Row ${rows.length + 1}: text after a closing quote. Check the quotes.`,
            );
        }
      } else cell += ch;
      continue;
    }
    if (ch === '"' && !started && cell === "") {
      quoted = true;
      started = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      started = false;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      started = false;
      if (rows.length > MAX_TABLE_ROWS + 50)
        throw new TableError(`Use at most ${MAX_TABLE_ROWS - 1} rows.`);
    } else if (ch === '"') {
      throw new TableError(
        `Row ${rows.length + 1}: a quote inside an unquoted cell. Check the quotes.`,
      );
    } else {
      cell += ch;
      started = true;
    }
  }
  if (quoted) throw new TableError("A quoted cell is never closed.");
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return checkSize(tidy(rows));
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
function unescapeXml(text: string) {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, code: string) => {
      if (code[0] === "#") {
        const n =
          code[1] === "x" || code[1] === "X"
            ? parseInt(code.slice(2), 16)
            : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000
          ? String.fromCodePoint(n)
          : "";
      }
      return ENTITIES[code] ?? whole;
    },
  );
}

/** Text of the <t> runs inside a string item, ignoring phonetic hints. */
function itemText(xml: string) {
  const plain = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of plain.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g))
    out += m[1] ?? "";
  return unescapeXml(out);
}

function attr(tag: string, name: string) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1] ?? "") : undefined;
}

function columnIndex(ref: string) {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel stores 0.1 + 0.2 style noise; keep 15 significant digits. */
function excelNumber(text: string) {
  const n = Number(text);
  if (!Number.isFinite(n)) return text;
  return String(Number(n.toPrecision(15)));
}

const MAX_XLSX_BYTES = 5_000_000;

/** The first sheet of an .xlsx workbook as rows of text. */
export function readXlsxTable(bytes: Uint8Array): string[][] {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b)
    throw new TableError(
      "This is not an .xlsx file. Save it as Excel Workbook (.xlsx) or CSV.",
    );
  let files: Record<string, Uint8Array>;
  let total = 0;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        const wanted =
          file.name === "xl/workbook.xml" ||
          file.name === "xl/_rels/workbook.xml.rels" ||
          file.name === "xl/sharedStrings.xml" ||
          /^xl\/worksheets\/[^/]+\.xml$/.test(file.name);
        total += wanted ? file.originalSize : 0;
        if (total > MAX_XLSX_BYTES * 4)
          throw new TableError("The workbook is too large to import.");
        return wanted;
      },
    });
  } catch (error) {
    if (error instanceof TableError) throw error;
    throw new TableError("The .xlsx file could not be opened.");
  }
  const text = (name: string) => {
    const data = files[name];
    return data ? strFromU8(data) : undefined;
  };
  const workbook = text("xl/workbook.xml") ?? "";
  const firstSheet = /<sheet\b[^>]*>/.exec(workbook)?.[0] ?? "";
  const relId = attr(firstSheet, "r:id");
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  let target: string | undefined;
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g))
    if (attr(m[0], "Id") === relId) target = attr(m[0], "Target");
  const sheetPath = target
    ? target.startsWith("/")
      ? target.slice(1)
      : `xl/${target.replace(/^\.\//, "")}`
    : "xl/worksheets/sheet1.xml";
  const sheet = text(sheetPath);
  if (!sheet) throw new TableError("The workbook has no sheet to read.");
  const shared: string[] = [];
  for (const m of (text("xl/sharedStrings.xml") ?? "").matchAll(
    /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g,
  ))
    shared.push(itemText(m[1] ?? ""));
  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number(attr(rm[1] ?? "", "r") ?? rows.length + 1);
    if (!Number.isInteger(rowNumber) || rowNumber < 1) continue;
    if (rowNumber > MAX_TABLE_ROWS + 50)
      throw new TableError(`Use at most ${MAX_TABLE_ROWS - 1} rows.`);
    const cells: string[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? "").matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const head = cm[1] ?? "";
      const body = cm[2] ?? "";
      const ref = attr(head, "r");
      const index = ref ? columnIndex(ref) : next;
      next = index + 1;
      if (index < 0 || index >= MAX_TABLE_COLUMNS * 2) continue;
      const type = attr(head, "t");
      const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let cell = "";
      if (type === "s") cell = shared[Number(value)] ?? "";
      else if (type === "inlineStr") cell = itemText(body);
      else if (type === "b") cell = value === "1" ? "TRUE" : "FALSE";
      else if (type === "str" || type === "e") cell = unescapeXml(value ?? "");
      else if (value !== undefined) cell = excelNumber(unescapeXml(value));
      cells[index] = cell;
    }
    rows[rowNumber - 1] = Array.from(cells, (c) => c ?? "");
  }
  return checkSize(tidy(Array.from(rows, (r) => r ?? [])));
}

/** A CSV or .xlsx file (by name) as rows. */
export function readTable(fileName: string, bytes: Uint8Array): string[][] {
  if (/\.xlsx$/i.test(fileName)) return readXlsxTable(bytes);
  if (/\.(csv|txt)$/i.test(fileName))
    return parseCsvTable(new TextDecoder("utf-8").decode(bytes));
  throw new TableError("Choose a .csv or .xlsx file.");
}

/** Quoting alone does not stop a spreadsheet running a formula. */
export function csvCell(value: string | number) {
  const text = String(value);
  const safe = /^[\s\uFEFF]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return /[",\r\n']/.test(safe) || safe !== text
    ? `"${safe.replace(/"/g, '""')}"`
    : safe;
}

export function tableCsv(rows: (string | number)[][]) {
  return (
    "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n"
  );
}

function xmlText(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Rows of text as a one-sheet .xlsx (inline strings, a bold header). */
export function tableXlsx(sheetName: string, rows: string[][]): Uint8Array {
  const encoder = new TextEncoder();
  const body = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map(
            (cell, c) =>
              `<c r="${columnName(c)}${r + 1}" t="inlineStr"${r === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`,
          )
          .join("")}</row>`,
    )
    .join("");
  const name = xmlText(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  const widths = (rows[0] ?? [])
    .map(
      (_, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="16" customWidth="1"/>`,
    )
    .join("");
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name || "Sheet1"}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${widths ? `<cols>${widths}</cols>` : ""}<sheetData>${body}</sheetData></worksheet>`,
  };
  return storedZip(
    Object.entries(files).map(([file, content]) => ({
      name: file,
      data: encoder.encode(content),
    })),
  );
}

// ---------------------------------------------------------------------------
// Cells: dates and amounts
// ---------------------------------------------------------------------------

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

function isoOf(y: number, m: number, d: number) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d ||
    y < 1990 ||
    y > 2200
  )
    return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * A date cell: 2026-04-05, 05-04-2026, 05/04/2026, 05.04.26, 05-Apr-2026,
 * 05 Apr 2026, or an Excel date number. Day first, as written in India.
 */
export function importDate(value: string): string | null {
  const text = value
    .trim()
    .replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, "");
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return isoOf(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const y = Number(m[3]);
    return isoOf(y < 100 ? 2000 + y : y, Number(m[2]), Number(m[1]));
  }
  m = /^(\d{1,2})[-/ ]([A-Za-z]{3,9})[-/ ,]+(\d{2}|\d{4})$/.exec(text);
  if (m) {
    const month = MONTHS.indexOf((m[2] ?? "").slice(0, 3).toLowerCase()) + 1;
    const y = Number(m[3]);
    return month ? isoOf(y < 100 ? 2000 + y : y, month, Number(m[1])) : null;
  }
  m = /^(\d{5})(\.\d+)?$/.exec(text);
  if (m) {
    const serial = Number(m[1]);
    // Excel's day 1 is 1900-01-01, and it counts a 29 Feb 1900 that never was.
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    return isoOf(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
    );
  }
  return null;
}

/**
 * An amount in rupees: 1,234.50, ₹ 1234, 1234.5 Cr/Dr markers removed by the
 * caller. Returns paise, or null when it isn't a plain amount of at most two
 * decimals.
 */
export function importPaise(value: string): number | null {
  const text = value.replace(/[₹,\s]/g, "").replace(/^INR/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole = "0", fraction = ""] = text.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(paise) && paise <= 1e15 ? paise : null;
}

/** Fold a name for matching: trimmed, single spaces, lower case. */
export function foldName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}
