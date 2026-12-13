import * as demo from "@repo/core";
import * as c from "@repo/contracts";
import { z } from "zod";
import type { Client } from "./client";
import { matchVersion } from "./masterServices";

/** Bank statement import and matching (doc 37, T45). */
export interface BankStatementService {
  list(ledgerId?: string): Promise<c.BankStatementSummary[]>;
  upload(input: c.StatementUploadInput): Promise<c.StatementUploadResult>;
  view(id: string): Promise<c.BankStatementView>;
  act(
    id: string,
    lineId: string,
    version: number,
    action: c.StatementLineAction,
  ): Promise<c.BankStatementView>;
  confirm(
    id: string,
    input: c.StatementConfirmInput,
  ): Promise<c.StatementConfirmResult>;
  remove(id: string): Promise<void>;
}

export function bankStatementServices({
  request,
}: Client): BankStatementService {
  return {
    list: (ledgerId) =>
      request(
        `/bank-statements${ledgerId ? `?ledgerId=${encodeURIComponent(ledgerId)}` : ""}`,
        z.array(c.BankStatementSummary),
      ),
    upload: (input) =>
      request("/bank-statements", c.StatementUploadResult, {
        body: c.StatementUploadInput.parse(input),
      }),
    view: (id) => request(`/bank-statements/${id}`, c.BankStatementView),
    act: (id, lineId, version, action) =>
      request(`/bank-statements/${id}/lines/${lineId}`, c.BankStatementView, {
        body: action,
        headers: matchVersion(version),
      }),
    confirm: (id, input) =>
      request(`/bank-statements/${id}/confirm`, c.StatementConfirmResult, {
        body: input,
      }),
    remove: async (id) => {
      await request(
        `/bank-statements/${id}`,
        z.object({ ok: z.literal(true) }),
        {
          method: "DELETE",
        },
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Demo: the same matching on the in-memory books
// ---------------------------------------------------------------------------

interface DemoLine extends Omit<c.BankStatementLine, "match" | "suggested"> {
  statementId: string;
  ledgerId: string;
  fingerprint: string;
}
const statements: (Omit<
  c.BankStatementSummary,
  "matchedCount" | "openCount"
> & {
  key: string;
})[] = [];
const lines: DemoLine[] = [];

function summary(s: (typeof statements)[number]): c.BankStatementSummary {
  const own = lines.filter((l) => l.statementId === s.id);
  const { key: _key, ...rest } = s;
  return {
    ...rest,
    matchedCount: own.filter((l) => l.status === "matched").length,
    openCount: own.filter((l) => l.status === "open").length,
  };
}

async function candidates(ledgerId: string): Promise<demo.MatchCandidate[]> {
  const [rec, parties] = await Promise.all([
    demo.bankService.reconciliation(ledgerId, "9999-12-31"),
    demo.partyService.list(),
  ]);
  return demo.bankCandidates(
    rec.ledger,
    rec.entries.map((e) => e.voucher),
    parties.map((p) => p.party),
  );
}

function statementOf(id: string) {
  const s = statements.find((x) => x.id === id);
  if (!s) throw new Error("This statement was not found.");
  return s;
}

async function view(id: string): Promise<c.BankStatementView> {
  const s = statementOf(id);
  const own = lines
    .filter((l) => l.statementId === id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.lineNo - b.lineNo);
  const all = await candidates(s.ledgerId);
  const suggestions = demo.suggestMatches(own, all);
  const byId = new Map(all.map((x) => [x.voucherId, x]));
  return {
    statement: summary(s),
    lines: own.map((l) => {
      const suggested = l.status === "open" ? suggestions.get(l.id) : undefined;
      const { statementId: _s, ledgerId: _l, fingerprint: _f, ...line } = l;
      return {
        ...line,
        match:
          (l.voucherId ? byId.get(l.voucherId) : undefined) ??
          (suggested ? byId.get(suggested) : undefined) ??
          null,
        suggested: !!suggested,
      };
    }),
    open: all.filter((x) => !x.clearedOn),
    windowDays: demo.MATCH_WINDOW_DAYS,
  };
}

async function match(line: DemoLine, voucherId: string) {
  if (line.status !== "open") throw new Error("This line isn't open.");
  const entry = (await candidates(line.ledgerId)).find(
    (x) => x.voucherId === voucherId,
  );
  if (!entry) throw new Error("That entry isn't on this bank account.");
  if (entry.amount !== line.credit - line.debit)
    throw new Error("The entry's amount isn't the line's amount.");
  if (entry.clearedOn)
    throw new Error("This entry is already ticked off against the bank.");
  const date = entry.date > line.date ? entry.date : line.date;
  await demo.bankService.setCleared(voucherId, date, line.ledgerId);
  line.status = "matched";
  line.voucherId = voucherId;
  line.version++;
}

function lineOf(id: string, lineId: string, version: number) {
  const line = lines.find((l) => l.statementId === id && l.id === lineId);
  if (!line) throw new Error("This line was not found.");
  if (line.version !== version)
    throw new Error("Someone else changed this line. Reload and try again.");
  return line;
}

export const demoBankStatementService: BankStatementService = {
  async list(ledgerId) {
    return statements
      .filter((s) => !ledgerId || s.ledgerId === ledgerId)
      .map(summary);
  },
  async upload(body) {
    const input = c.StatementUploadInput.omit({ ledgerId: true })
      .extend({ ledgerId: z.string().min(1) })
      .parse(body);
    const key = `${input.ledgerId}:${JSON.stringify(input.lines)}`;
    const existing = statements.find((s) => s.key === key);
    if (existing)
      return {
        statement: summary(existing),
        duplicates: 0,
        alreadyUploaded: true,
      };
    const id = crypto.randomUUID();
    const dates = input.lines.map((l) => l.date).sort();
    const prints = demo.statementFingerprints(input.lines);
    let added = 0;
    input.lines.forEach((l, i) => {
      const fingerprint = prints[i] ?? String(i);
      if (
        lines.some(
          (x) => x.ledgerId === input.ledgerId && x.fingerprint === fingerprint,
        )
      )
        return;
      added++;
      lines.push({
        ...l,
        id: crypto.randomUUID(),
        statementId: id,
        ledgerId: input.ledgerId,
        fingerprint,
        status: "open",
        voucherId: null,
        version: 1,
      });
    });
    const s = {
      id,
      key,
      ledgerId: input.ledgerId,
      fileName: input.fileName,
      fromDate: dates[0] ?? demo.today(),
      toDate: dates[dates.length - 1] ?? demo.today(),
      lineCount: input.lines.length,
      addedCount: added,
      createdAt: new Date().toISOString(),
      createdByName: "You (demo)",
    };
    statements.unshift(s);
    return {
      statement: summary(s),
      duplicates: input.lines.length - added,
      alreadyUploaded: false,
    };
  },
  view,
  async act(id, lineId, version, action) {
    const line = lineOf(id, lineId, version);
    if (action.action === "match") await match(line, action.voucherId);
    else if (action.action === "unmatch") {
      if (line.status !== "matched" || !line.voucherId)
        throw new Error("This line isn't matched.");
      await demo.bankService.setCleared(line.voucherId, null, line.ledgerId);
      line.status = "open";
      line.voucherId = null;
      line.version++;
    } else {
      line.status = action.action === "ignore" ? "ignored" : "open";
      line.version++;
    }
    return view(id);
  },
  async confirm(id, input) {
    let confirmed = 0;
    const problems: string[] = [];
    for (const item of input.lines) {
      try {
        await match(lineOf(id, item.id, item.version), item.voucherId);
        confirmed++;
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    return { confirmed, problems, view: await view(id) };
  },
  async remove(id) {
    const own = lines.filter((l) => l.statementId === id);
    if (own.some((l) => l.status === "matched"))
      throw new Error("Unmatch this statement's lines before removing it.");
    statements.splice(statements.indexOf(statementOf(id)), 1);
    for (const l of own) lines.splice(lines.indexOf(l), 1);
  },
};
