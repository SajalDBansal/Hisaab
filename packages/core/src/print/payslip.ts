/** Payslip for one employee and one posted month (doc 37, T48). */
import { formatDate } from "../dates";
import { amountInWords, formatAmount } from "../money";
import { stateName } from "../states";
import type { Firm } from "../types";
import {
  deductionAccount,
  monthName,
  type Employee,
  type PayrollLine,
  type PayrollRun,
} from "../accounting/payroll";

const esc = (s: string | number | undefined | null) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export interface PayslipInput {
  firm: Firm;
  run: Pick<PayrollRun, "month" | "date">;
  line: PayrollLine;
  /** Current master details (bank, PAN); the run's snapshot is used without it. */
  employee?: Employee;
  /** Paid so far against this month. */
  paid?: number;
}

export function payslipHtml({
  firm,
  run,
  line,
  employee,
  paid,
}: PayslipInput): string {
  const firmLine = [firm.address, firm.city, stateName(firm.stateCode)]
    .filter(Boolean)
    .join(", ");
  const rows = (cells: [string, number][]) =>
    cells
      .map(
        ([label, amount]) =>
          `<tr><td>${esc(label)}</td><td class="n">${esc(formatAmount(amount))}</td></tr>`,
      )
      .join("");
  const earnings: [string, number][] = [
    ...line.paidEarnings.map((e): [string, number] => [e.head, e.amount]),
    ...(line.additions ?? []).map((a): [string, number] => [a.head, a.amount]),
  ];
  const deductions: [string, number][] = line.deductions
    .filter((d) => d.amount)
    .map((d) => [
      deductionAccount(d) === "tds:192" ? `${d.head} (TDS u/s 192)` : d.head,
      d.amount,
    ]);
  const info = (label: string, value?: string | number) =>
    value === undefined || value === ""
      ? ""
      : `<tr><td class="muted">${esc(label)}</td><td>${esc(value)}</td></tr>`;
  const bank = employee?.bankAccount
    ? [employee.bankName, employee.bankAccount, employee.ifsc]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=800"><title>Payslip - ${esc(line.employeeName)} - ${esc(monthName(run.month))}</title><style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0 16px; color: #17201b; background: white; font: 12px Arial, sans-serif; }
  .top { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #17201b; padding-bottom: 10px; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 0; text-align: right; }
  p { margin: 2px 0; } .muted { color: #526158; }
  table { width: 100%; border-collapse: collapse; } td, th { padding: 6px 5px; border-bottom: 1px solid #d9e0db; text-align: left; vertical-align: top; }
  th { background: #edf2ee; } .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .info { margin: 12px 0; } .info td { border: none; padding: 3px 5px; width: 25%; }
  .cols { display: flex; gap: 12px; } .cols > div { flex: 1; }
  .total td { font-weight: 700; background: #f3f6f4; }
  .net { margin-top: 14px; padding: 10px; background: #f3f6f4; border-radius: 4px; font-size: 14px; }
  .net b { font-size: 16px; } .foot { display: flex; justify-content: space-between; margin-top: 36px; }
  </style></head><body>
  <div class="top"><div><h1>${esc(firm.name)}</h1>${firmLine ? `<p class="muted">${esc(firmLine)}</p>` : ""}${firm.phone ? `<p>Phone: ${esc(firm.phone)}</p>` : ""}</div>
  <div><h2>PAYSLIP</h2><p class="muted" style="text-align:right">${esc(monthName(run.month))}</p></div></div>
  <table class="info"><tbody>
  <tr><td class="muted">Employee</td><td><b>${esc(line.employeeName)}</b></td><td class="muted">Days in month</td><td>${esc(line.daysInMonth)}</td></tr>
  ${info("Code", line.employeeCode)}${info("Designation", line.designation)}
  <tr><td class="muted">Paid days</td><td>${esc(line.paidDays)}</td><td class="muted">Leave days</td><td>${esc(line.leaveDays ?? 0)}</td></tr>
  ${info("Date of joining", employee ? formatDate(employee.joiningDate) : undefined)}${info("PAN", employee?.pan)}${info("Bank", bank)}${info("Salary date", formatDate(run.date))}
  </tbody></table>
  <div class="cols"><div><table><thead><tr><th>Earnings</th><th class="n">Amount</th></tr></thead><tbody>${rows(earnings)}<tr class="total"><td>Gross earnings</td><td class="n">${esc(formatAmount(line.gross))}</td></tr></tbody></table></div>
  <div><table><thead><tr><th>Deductions</th><th class="n">Amount</th></tr></thead><tbody>${deductions.length ? rows(deductions) : `<tr><td class="muted">None</td><td></td></tr>`}<tr class="total"><td>Total deductions</td><td class="n">${esc(formatAmount(line.totalDeductions))}</td></tr></tbody></table></div></div>
  <div class="net">Net pay: <b>₹ ${esc(formatAmount(line.net))}</b><br>${esc(amountInWords(line.net))}${paid !== undefined ? `<br><span class="muted">Paid: ₹ ${esc(formatAmount(paid))}${paid < line.net ? ` · Balance: ₹ ${esc(formatAmount(line.net - paid))}` : ""}</span>` : ""}</div>
  <div class="foot"><p class="muted">This is a computer-generated payslip.</p><p style="text-align:right">For ${esc(firm.name)}<br><br><br>Authorised signatory</p></div>
  </body></html>`;
}
