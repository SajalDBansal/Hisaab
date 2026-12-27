import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import {
  computePayrollLine,
  defaultPayrollLines,
  employedDays,
  formatINR,
  monthEnd,
  monthName,
  payrollPaid,
  today,
  type Employee,
  type PayrollLineInput,
  type PayrollRun,
} from "@repo/core";
import {
  Badge,
  Button,
  Card,
  DateField,
  Header,
  KeyValue,
  PickerSheet,
  QueryView,
  Screen,
  SelectField,
  TextField,
  Txt,
  showError,
  showToast,
} from "@/components";
import {
  useEmployees,
  usePayrollRuns,
  useRunAction,
  useSaveRun,
} from "@/data/payrollHooks";
import { useLedgers } from "@/data/queries";
import { confirmAction } from "@/data/confirm";
import {
  fromRows,
  PayHeadsField,
  toRows,
  type HeadRow,
} from "@/forms/PayHeadsField";
import { space } from "@/theme";

/** A month's salary run (doc 37, T48): draft lines, posting, payments, payslips. */
export default function PayrollRunScreen() {
  const { id, month } = useLocalSearchParams<{ id?: string; month?: string }>();
  const runs = usePayrollRuns();
  const employees = useEmployees();
  return (
    <Screen header={<Header title="Salary run" subtitle="Payroll" />}>
      <QueryView query={runs}>
        {(rows) => (
          <QueryView query={employees}>
            {(people) => {
              const run = rows.find((r) => r.id === id);
              if (run && run.status !== "draft") return <PostedRun run={run} />;
              const m = run?.month ?? month;
              if (!m) return <Txt>Choose a month from Payroll.</Txt>;
              return (
                <DraftRun
                  key={run?.id ?? m}
                  month={m}
                  run={run}
                  people={people}
                />
              );
            }}
          </QueryView>
        )}
      </QueryView>
    </Screen>
  );
}

type LineForm = {
  employeeId: string;
  paidDays: string;
  leaveDays: string;
  earnings: HeadRow[];
  additions: HeadRow[];
  deductions: HeadRow[];
};

const toForm = (l: PayrollLineInput): LineForm => ({
  employeeId: l.employeeId,
  paidDays: String(l.paidDays),
  leaveDays: l.leaveDays ? String(l.leaveDays) : "",
  earnings: toRows(l.earnings),
  additions: toRows(l.additions),
  deductions: toRows(l.deductions),
});
const toInput = (l: LineForm): PayrollLineInput => ({
  employeeId: l.employeeId,
  paidDays: Number(l.paidDays || 0),
  leaveDays: l.leaveDays ? Number(l.leaveDays) : undefined,
  earnings: fromRows(l.earnings),
  additions: fromRows(l.additions),
  deductions: fromRows(l.deductions),
});

function DraftRun({
  month,
  run,
  people,
}: {
  month: string;
  run?: PayrollRun;
  people: Employee[];
}) {
  const [date, setDate] = useState(run?.date ?? monthEnd(month));
  const [lines, setLines] = useState<LineForm[]>(() =>
    (run?.lines ?? defaultPayrollLines(people, month)).map(toForm),
  );
  const save = useSaveRun();
  const action = useRunAction();
  const preview = (l: LineForm) => {
    const employee = people.find((e) => e.id === l.employeeId);
    try {
      return employee
        ? computePayrollLine(toInput(l), employee, month)
        : undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  const results = lines.map(preview);
  const total = results.reduce(
    (s, r) => s + (r && typeof r === "object" ? r.net : 0),
    0,
  );
  const set = (i: number, patch: Partial<LineForm>) =>
    setLines((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const submit = async (post: boolean) => {
    try {
      const input = { month, date, lines: lines.map(toInput) };
      const saved = await save.mutateAsync({
        input,
        id: run?.id,
        version: run?.version,
      });
      if (post) {
        await action.mutateAsync({
          kind: "post",
          id: saved.id,
          version: saved.version,
        });
        showToast("Salary posted");
      }
      router.replace(`/payroll/run?id=${saved.id}`);
    } catch (error) {
      showError("Couldn't save the salary run", error);
    }
  };
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="heading">{monthName(month)}</Txt>
      <DateField
        label="Salary date (posting)"
        value={date}
        onChange={setDate}
      />
      {!lines.length ? (
        <Txt tone="body">No employees were on the rolls this month.</Txt>
      ) : null}
      {lines.map((l, i) => {
        const employee = people.find((e) => e.id === l.employeeId);
        const r = results[i];
        return (
          <Card key={l.employeeId}>
            <View style={{ gap: space.sm }}>
              <Txt variant="bodyStrong">{employee?.name ?? "Employee"}</Txt>
              <Txt variant="caption" tone="body">
                {employee ? employedDays(employee, month) : 0} of{" "}
                {Number(monthEnd(month).slice(8))} days on the rolls
              </Txt>
              <View style={{ flexDirection: "row", gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <TextField
                    label="Paid days"
                    value={l.paidDays}
                    keyboardType="decimal-pad"
                    onChangeText={(paidDays) => set(i, { paidDays })}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <TextField
                    label="Leave days"
                    value={l.leaveDays}
                    keyboardType="decimal-pad"
                    onChangeText={(leaveDays) => set(i, { leaveDays })}
                  />
                </View>
              </View>
              <PayHeadsField
                title="Monthly earnings (full month)"
                rows={l.earnings}
                onChange={(earnings) => set(i, { earnings })}
                placeholder="Basic"
              />
              <PayHeadsField
                title="One-off additions"
                rows={l.additions}
                onChange={(additions) => set(i, { additions })}
                placeholder="Bonus"
              />
              <PayHeadsField
                title="Deductions"
                rows={l.deductions}
                onChange={(deductions) => set(i, { deductions })}
                deductions
                placeholder="Advance recovery"
              />
              {typeof r === "object" ? (
                <>
                  <KeyValue label="Gross" value={formatINR(r.gross)} />
                  <KeyValue
                    label="Deductions"
                    value={formatINR(r.totalDeductions)}
                  />
                  <KeyValue label="Net pay" value={formatINR(r.net)} strong />
                </>
              ) : r ? (
                <Txt tone="body">{r}</Txt>
              ) : null}
              <Button
                label="Leave out of this run"
                icon="x"
                size="sm"
                onPress={() => setLines((all) => all.filter((_, j) => j !== i))}
              />
            </View>
          </Card>
        );
      })}
      <KeyValue
        label="Net pay, all employees"
        value={formatINR(total)}
        strong
      />
      <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
        <Button
          write
          label="Save draft"
          icon="save"
          loading={save.isPending && !action.isPending}
          onPress={() => void submit(false)}
        />
        <Button
          write
          label="Post salary"
          icon="check"
          variant="primary"
          loading={action.isPending}
          onPress={() => void submit(true)}
        />
        {run ? (
          <Button
            write
            label="Discard draft"
            icon="trash-2"
            onPress={() =>
              confirmAction(
                "Discard this draft?",
                "Nothing has been posted.",
                "Discard",
                () =>
                  void action
                    .mutateAsync({
                      kind: "cancel",
                      id: run.id,
                      version: run.version,
                      reason: "Draft discarded",
                    })
                    .then(() => router.replace("/payroll"))
                    .catch((e) => showError("Couldn't discard", e)),
              )
            }
          />
        ) : null}
      </View>
    </View>
  );
}

function PostedRun({ run }: { run: PayrollRun }) {
  const ledgers = useLedgers();
  const action = useRunAction();
  const paid = payrollPaid(run);
  const [date, setDate] = useState(today() < run.date ? run.date : today());
  const [ledgerId, setLedgerId] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [reason, setReason] = useState("");
  const ledger = ledgers.data?.find((l) => l.ledger.id === ledgerId)?.ledger;
  const due = useMemo(
    () =>
      run.lines
        .map((l) => ({ l, due: l.net - (paid.get(l.employeeId) ?? 0) }))
        .filter((r) => r.due > 0),
    [run, paid],
  );
  const live = run.status === "posted";
  const pay = async (employeeIds: string[]) => {
    if (!ledgerId)
      return showError("Couldn't pay", "Choose the cash or bank account.");
    try {
      await action.mutateAsync({
        kind: "pay",
        id: run.id,
        version: run.version,
        input: {
          date,
          ledgerId,
          lines: due
            .filter((r) => employeeIds.includes(r.l.employeeId))
            .map((r) => ({ employeeId: r.l.employeeId, amount: r.due })),
        },
      });
      showToast("Salary paid");
    } catch (error) {
      showError("Couldn't pay", error);
    }
  };
  const cancel = (kind: "run" | string) => {
    if (!reason.trim())
      return showError("Couldn't cancel", "Say why you're cancelling.");
    const args =
      kind === "run"
        ? { kind: "cancel" as const, id: run.id, version: run.version, reason }
        : {
            kind: "cancel-payment" as const,
            id: run.id,
            paymentId: kind,
            version: run.version,
            reason,
          };
    confirmAction(
      kind === "run" ? "Cancel this salary run?" : "Cancel this payment?",
      "Its journal is cancelled; the entry keeps its number.",
      "Cancel it",
      () =>
        void action
          .mutateAsync(args)
          .then(() => setReason(""))
          .catch((e) => showError("Couldn't cancel", e)),
    );
  };
  return (
    <View style={{ gap: space.md }}>
      <View
        style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}
      >
        <Txt variant="heading">{monthName(run.month)}</Txt>
        <Badge label={run.status} tone={live ? "ok" : "bad"} />
      </View>
      <KeyValue label="Gross salary" value={formatINR(run.gross)} />
      <KeyValue label="Deductions" value={formatINR(run.deductions)} />
      <KeyValue label="Net pay" value={formatINR(run.net)} strong />
      {run.cancelReason ? (
        <KeyValue label="Cancelled" value={run.cancelReason} />
      ) : null}
      {run.journalId ? (
        <Button
          label="Open the salary journal"
          icon="book-open"
          size="sm"
          onPress={() => router.push(`/voucher/${run.journalId}`)}
        />
      ) : null}
      {run.lines.map((l) => {
        const p = paid.get(l.employeeId) ?? 0;
        return (
          <Card key={l.employeeId}>
            <View style={{ gap: space.xs }}>
              <Txt variant="bodyStrong">{l.employeeName}</Txt>
              <Txt variant="caption" tone="body">
                {l.paidDays} of {l.daysInMonth} days paid · gross{" "}
                {formatINR(l.gross)} · deductions {formatINR(l.totalDeductions)}
              </Txt>
              <KeyValue label="Net pay" value={formatINR(l.net)} strong />
              <KeyValue
                label={p >= l.net ? "Paid" : "Paid / due"}
                value={
                  p >= l.net
                    ? formatINR(p)
                    : `${formatINR(p)} / ${formatINR(l.net - p)}`
                }
              />
              <View
                style={{
                  flexDirection: "row",
                  gap: space.sm,
                  flexWrap: "wrap",
                }}
              >
                <Button
                  label="Payslip"
                  icon="file-text"
                  size="sm"
                  onPress={() =>
                    router.push(
                      `/payroll/payslip?id=${run.id}&employee=${l.employeeId}`,
                    )
                  }
                />
                {live && p < l.net ? (
                  <Button
                    write
                    label="Pay"
                    icon="send"
                    size="sm"
                    loading={action.isPending}
                    onPress={() => void pay([l.employeeId])}
                  />
                ) : null}
              </View>
            </View>
          </Card>
        );
      })}
      {live && due.length ? (
        <View style={{ gap: space.sm }}>
          <Txt variant="label">Pay salaries</Txt>
          <SelectField
            label="Pay from"
            value={ledger?.name}
            placeholder="Cash or bank account"
            onPress={() => setPicking(true)}
          />
          <DateField
            label="Payment date"
            value={date}
            onChange={setDate}
            min={run.date}
          />
          <Button
            write
            label={`Pay all unpaid (${formatINR(due.reduce((s, r) => s + r.due, 0))})`}
            icon="send"
            variant="primary"
            loading={action.isPending}
            onPress={() => void pay(due.map((r) => r.l.employeeId))}
          />
        </View>
      ) : null}
      {run.payments.length ? <Txt variant="label">Payments</Txt> : null}
      {run.payments.map((p) => (
        <Card key={p.id}>
          <View style={{ gap: space.xs }}>
            <KeyValue
              label={`${p.date} · ${p.lines.length} employee${p.lines.length === 1 ? "" : "s"}`}
              value={formatINR(p.amount)}
            />
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Badge
                label={p.status}
                tone={p.status === "posted" ? "ok" : "bad"}
              />
              <Button
                label="Journal"
                size="sm"
                onPress={() => router.push(`/voucher/${p.journalId}`)}
              />
              {p.status === "posted" ? (
                <Button
                  write
                  label="Cancel payment"
                  size="sm"
                  onPress={() => cancel(p.id)}
                />
              ) : null}
            </View>
          </View>
        </Card>
      ))}
      {live ? (
        <View style={{ gap: space.sm }}>
          <TextField
            label="Reason to cancel (payment or run)"
            value={reason}
            onChangeText={setReason}
            maxLength={200}
          />
          <Button
            write
            label="Cancel salary run"
            icon="x-circle"
            onPress={() => cancel("run")}
          />
          <Txt variant="caption" tone="body">
            A posted run can&apos;t be changed. Cancel its payments, then the
            run, and run the month again.
          </Txt>
        </View>
      ) : null}
      <PickerSheet
        visible={picking}
        title="Pay from"
        onClose={() => setPicking(false)}
        onSelect={(id) => {
          setLedgerId(id);
          setPicking(false);
        }}
        options={(ledgers.data ?? []).map((l) => ({
          id: l.ledger.id,
          title: l.ledger.name,
          subtitle: `Balance ${formatINR(l.balance)}`,
        }))}
      />
    </View>
  );
}
