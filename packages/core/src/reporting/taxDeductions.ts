/** TDS receivable and TCS payable registers (doc 37, T28). */
import { isPosted } from "../accounting/bills";
import { formatDate } from "../dates";
import {
  appendTotals,
  moneyColumn,
  numberColumn,
  reportRow,
  textColumn,
  voucherParty,
} from "./helpers";
import type { ReportBooks, ReportRequest, ReportSection } from "./types";

const inPeriod = (books: ReportBooks, request: ReportRequest) =>
  books.vouchers
    .filter(
      (v) =>
        isPosted(v) &&
        v.date >= request.from &&
        v.date <= request.to &&
        (!request.partyId || v.partyId === request.partyId),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.number.localeCompare(b.number),
    );

/** Receipts where the customer deducted TDS: what we can claim against our tax. */
export function tdsReceivableSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  return appendTotals({
    title: "TDS deducted by customers",
    columns: [
      textColumn("Date"),
      textColumn("Receipt"),
      textColumn("Customer"),
      textColumn("Section"),
      numberColumn("Rate %"),
      moneyColumn("Bills settled"),
      moneyColumn("Received"),
      moneyColumn("TDS receivable"),
    ],
    rows: inPeriod(books, request)
      .filter((v) => v.type === "receipt" && v.tds?.amount)
      .map((v) =>
        reportRow(
          formatDate(v.date),
          v.number,
          voucherParty(books, v)?.name ?? "",
          v.tds!.section,
          v.tds!.rate,
          v.amount + v.tds!.amount,
          v.amount,
          v.tds!.amount,
        ),
      ),
  });
}

/** Sales on which TCS was collected: what is owed to the government. */
export function tcsPayableSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  return appendTotals({
    title: "TCS collected on sales",
    columns: [
      textColumn("Date"),
      textColumn("Bill"),
      textColumn("Customer"),
      textColumn("Section"),
      numberColumn("Rate %"),
      moneyColumn("Bill value"),
      moneyColumn("TCS"),
      moneyColumn("Total billed"),
    ],
    rows: inPeriod(books, request)
      .filter((v) => v.type === "sale" && v.tcs?.amount)
      .map((v) =>
        reportRow(
          formatDate(v.date),
          v.number,
          voucherParty(books, v)?.name ?? "",
          v.tcs!.section,
          v.tcs!.rate,
          v.amount - v.tcs!.amount,
          v.tcs!.amount,
          v.amount,
        ),
      ),
  });
}
