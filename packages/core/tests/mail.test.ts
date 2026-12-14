import { describe, expect, test } from "bun:test";
import type { ReminderDue } from "../src/accounting/reminders";
import { checkParty } from "../src/validation";
import { cleanParty } from "../src/books/masters";
import {
  emailReminderTargets,
  mailErrorCategory,
  reminderDedupeKey,
  reminderMail,
  statementMail,
} from "../src/print/mail";

const due = (partyId: string): ReminderDue => ({
  partyId,
  partyName: partyId,
  phone: "",
  pending: 10_000,
  overdueDays: 3,
  reason: "overdue",
  bill: { number: "SI/1", dueDate: "2026-12-01", pending: 10_000 },
});

describe("email (doc 37, T14/T64)", () => {
  test("automatic reminders skip parties without email or opted out", () => {
    const r = emailReminderTargets(
      [due("a"), due("b"), due("c"), due("d")],
      [
        { id: "a", email: " a@x.in " },
        { id: "b", email: "" },
        { id: "c", email: "c@x.in", autoReminders: false },
      ],
    );
    expect(r.send).toEqual([{ due: due("a"), email: "a@x.in" }]);
    expect(r.skipped).toEqual([
      { partyId: "b", reason: "no-email" },
      { partyId: "c", reason: "opted-out" },
      { partyId: "d", reason: "no-email" },
    ]);
  });

  test("one reminder key per party per day", () => {
    expect(reminderDedupeKey("p1", "2026-12-13")).toBe(
      "reminder:p1:2026-12-13",
    );
    expect(reminderDedupeKey("p1", "2026-12-14")).not.toBe(
      reminderDedupeKey("p1", "2026-12-13"),
    );
  });

  test("subjects and bodies", () => {
    const firm = { name: "Sharma Traders" } as never;
    const m = reminderMail({
      firm,
      partyName: "Gupta",
      balance: 123_400,
      openBills: [],
    });
    expect(m.subject).toContain("Sharma Traders");
    expect(m.subject).toContain("1,234");
    expect(m.text).toContain("Namaste Gupta");
    const s = statementMail({
      firm,
      partyName: "Gupta",
      from: "2026-04-01",
      to: "2026-12-13",
    });
    expect(s.subject).toContain("Statement of account");
    expect(s.text).toContain("attached");
  });

  test("SMTP failures: retry only what may pass later", () => {
    expect(mailErrorCategory({ code: "EAUTH", responseCode: 535 })).toEqual({
      category: "auth",
      retry: false,
    });
    expect(mailErrorCategory({ code: "ECONNECTION" }).retry).toBe(true);
    expect(mailErrorCategory({ code: "ETIMEDOUT" }).category).toBe(
      "connection",
    );
    expect(mailErrorCategory({ code: "EENVELOPE", responseCode: 550 })).toEqual(
      { category: "rejected", retry: false },
    );
    expect(mailErrorCategory({ code: "EENVELOPE", responseCode: 451 })).toEqual(
      { category: "temporary", retry: true },
    );
    expect(mailErrorCategory({ code: "ETLS" }).retry).toBe(false);
    expect(mailErrorCategory({}).category).toBe("unknown");
  });

  test("party email is checked and trimmed", () => {
    const base = {
      name: "Gupta",
      type: "customer" as const,
      phone: "",
      city: "",
      stateCode: "07",
      creditDays: 0,
      creditLimit: 0,
      openingBalance: 0,
    };
    expect(checkParty({ ...base, email: "not-an-email" }, []).email).toBe(
      "Enter a valid email.",
    );
    expect(checkParty({ ...base, email: "" }, []).email).toBeUndefined();
    expect(cleanParty({ ...base, email: " g@x.in " }).email).toBe("g@x.in");
  });
});
