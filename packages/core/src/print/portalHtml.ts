/**
 * The page a party opens from its portal link (doc 37, T15): served by the API
 * as plain HTML with no scripts, so it works on any phone and under a strict
 * content security policy. Every value is escaped; the QR is our own SVG.
 */
import { formatDate } from "../dates";
import { formatAmount, formatINR } from "../money";
import type { PortalData } from "../portal";

const esc = (s: string | number | undefined | null) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const drCr = (paise: number) =>
  paise === 0
    ? "0.00"
    : `${formatAmount(Math.abs(paise))} ${paise > 0 ? "Dr" : "Cr"}`;

export function portalHtml(
  data: PortalData & { expiresAt: string },
  /** Absolute path of this link, e.g. /portal/<token>; bill links hang off it. */
  base: string,
  options: { pdf: boolean } = { pdf: false },
): string {
  const { firm, party, statement: s } = data;
  const bills = data.openBills.length
    ? data.openBills
        .map(
          (b) =>
            `<tr><td>${b.id ? `<a href="${esc(base)}/bills/${esc(b.id)}">${esc(b.number)}</a>` : esc(b.number)}<div class="muted small">${esc(formatDate(b.date))}${b.overdueDays ? ` · <span class="late">${esc(b.overdueDays)} days overdue</span>` : ` · due ${esc(formatDate(b.dueDate))}`}</div></td><td class="n">${esc(formatAmount(b.pending))}${b.id && options.pdf ? `<div class="small"><a href="${esc(base)}/bills/${esc(b.id)}/pdf">PDF</a></div>` : ""}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="2" class="muted">No open bills.</td></tr>`;
  const rows = s.rows.length
    ? s.rows
        .map(
          (r) =>
            `<tr><td>${esc(r.date)}<div class="muted small">${esc(r.type)} ${esc(r.number)}</div></td><td class="n">${r.debit ? esc(formatAmount(r.debit)) : ""}</td><td class="n">${r.credit ? esc(formatAmount(r.credit)) : ""}</td><td class="n">${esc(drCr(r.balance))}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4" class="muted">No entries in this period.</td></tr>`;
  const pay = data.upi
    ? `<div class="card pay"><div><p class="muted">Amount due</p><p class="big">${esc(formatINR(data.due))}</p><a class="button" href="${esc(data.upi.link)}">Pay with UPI</a><p class="muted small">Or scan the code with any UPI app.</p></div><div class="qr">${data.upi.qrSvg}</div></div>`
    : data.due > 0
      ? `<div class="card"><p class="muted">Amount due</p><p class="big">${esc(formatINR(data.due))}</p></div>`
      : "";
  const query = `from=${esc(data.period.from)}&amp;to=${esc(data.period.to)}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(firm.name)} - account of ${esc(party.name)}</title><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f6f4; color: #17201b; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 16px; display: grid; gap: 14px; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 16px; margin: 0 0 8px; }
  p { margin: 2px 0; } .muted { color: #526158; } .small { font-size: 12.5px; } .late { color: #a33a1f; }
  .card { background: #fff; border: 1px solid #d9e0db; border-radius: 10px; padding: 14px; }
  .pay { display: flex; gap: 14px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .big { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .button { display: inline-block; margin: 8px 0 4px; background: #1f6b47; color: #fff; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 600; }
  .qr svg { display: block; width: 160px; height: 160px; }
  table { width: 100%; border-collapse: collapse; } td, th { padding: 7px 4px; border-bottom: 1px solid #e4e9e5; text-align: left; vertical-align: top; }
  th { font-size: 12.5px; color: #526158; font-weight: 600; } .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  a { color: #1f6b47; } form { display: flex; gap: 8px; flex-wrap: wrap; align-items: end; margin-bottom: 10px; }
  label { font-size: 12.5px; color: #526158; display: grid; gap: 2px; } input, button { font: inherit; padding: 6px 8px; border: 1px solid #b9c5bd; border-radius: 6px; background: #fff; }
  button { background: #17201b; color: #fff; border-color: #17201b; }
  .summary { display: flex; gap: 8px; margin-bottom: 8px; } .summary div { flex: 1; background: #f3f6f4; border-radius: 6px; padding: 8px; font-size: 12.5px; } .summary b { display: block; font-size: 14px; }
  footer { font-size: 12.5px; color: #526158; text-align: center; padding: 8px 0 24px; }
  </style></head><body><main>
  <header class="card"><h1>${esc(firm.name)}</h1>${firm.address ? `<p class="muted">${esc(firm.address)}</p>` : ""}${firm.gstin ? `<p class="small">GSTIN ${esc(firm.gstin)}</p>` : ""}${[firm.phone, firm.email].filter(Boolean).length ? `<p class="small">${esc([firm.phone, firm.email].filter(Boolean).join(" · "))}</p>` : ""}</header>
  <section class="card"><p class="muted small">${party.type === "customer" ? "Account of" : "Supplier account of"}</p><h2>${esc(party.name)}</h2>${party.gstin ? `<p class="small">GSTIN ${esc(party.gstin)}</p>` : ""}<p><b>${esc(s.balanceText)}</b></p></section>
  ${pay}
  <section class="card"><h2>Open bills</h2><table><thead><tr><th>Bill</th><th class="n">Pending</th></tr></thead><tbody>${bills}</tbody></table></section>
  <section class="card"><h2>Statement of account</h2>
  <form method="get" action="${esc(base)}"><label>From<input type="date" name="from" value="${esc(data.period.from)}"></label><label>To<input type="date" name="to" value="${esc(data.period.to)}"></label><button type="submit">Show</button></form>
  <div class="summary"><div>Opening<b>${esc(drCr(s.opening))}</b></div><div>Closing<b>${esc(drCr(s.closing))}</b></div></div>
  <table><thead><tr><th>Date</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="small" style="margin-top:8px"><a href="${esc(base)}/statement?${query}">Printable statement</a></p></section>
  <footer>This private link works until ${esc(formatDate(data.expiresAt.slice(0, 10)))}. Please don't forward it.</footer>
  </main></body></html>`;
}
