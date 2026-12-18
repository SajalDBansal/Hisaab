import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  formatINR,
  lastMonths,
  monthName,
  payrollPaid,
  today,
  type PayrollRun,
} from "@repo/core";
import {
  Badge,
  Button,
  ChipRow,
  Chip,
  EmptyState,
  Header,
  ListRow,
  QueryView,
  Screen,
  Segmented,
  Txt,
} from "@/components";
import {
  useEmployees,
  usePayrollOn,
  usePayrollRuns,
} from "@/data/payrollHooks";
import { space } from "@/theme";

const unpaid = (run: PayrollRun) =>
  run.net - [...payrollPaid(run).values()].reduce((s, n) => s + n, 0);

/** Payroll (doc 37, T48): salary runs by month and the employee master. */
export default function PayrollScreen() {
  const on = usePayrollOn();
  const [tab, setTab] = useState<"runs" | "employees">("runs");
  const runs = usePayrollRuns();
  const employees = useEmployees();
  return (
    <Screen
      header={
        <Header
          title="Payroll"
          subtitle="Employees, salary runs and payslips"
        />
      }
    >
      {!on ? (
        <Txt tone="body">
          Payroll is switched off, or your role can&apos;t see salaries. The
          owner can turn it on in Settings → Features.
        </Txt>
      ) : (
        <>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "runs", label: "Salary runs" },
              { value: "employees", label: "Employees" },
            ]}
          />
          {tab === "runs" ? (
            <QueryView query={runs}>
              {(rows) => {
                const live = new Set(
                  rows
                    .filter((r) => r.status !== "cancelled")
                    .map((r) => r.month),
                );
                const open = lastMonths(today(), 3)
                  .reverse()
                  .filter((m) => !live.has(m));
                return (
                  <View style={{ gap: space.sm }}>
                    {open.length ? (
                      <>
                        <Txt variant="label">Run payroll for</Txt>
                        <ChipRow>
                          {open.map((m) => (
                            <Chip
                              key={m}
                              label={monthName(m)}
                              onPress={() =>
                                router.push(`/payroll/run?month=${m}`)
                              }
                            />
                          ))}
                        </ChipRow>
                      </>
                    ) : null}
                    {rows.map((r, i) => (
                      <ListRow
                        key={r.id}
                        title={monthName(r.month)}
                        subtitle={`${r.lines.length} employee${r.lines.length === 1 ? "" : "s"} · net ${formatINR(r.net)}${r.status === "posted" ? ` · unpaid ${formatINR(unpaid(r))}` : ""}`}
                        right={
                          <Badge
                            label={r.status}
                            tone={
                              r.status === "posted"
                                ? unpaid(r)
                                  ? "warn"
                                  : "ok"
                                : r.status === "draft"
                                  ? "neutral"
                                  : "bad"
                            }
                          />
                        }
                        last={i === rows.length - 1}
                        chevron
                        onPress={() => router.push(`/payroll/run?id=${r.id}`)}
                      />
                    ))}
                    {!rows.length ? (
                      <EmptyState icon="users" title="No salary runs yet" />
                    ) : null}
                    <Button
                      label="Payroll register"
                      icon="file-text"
                      size="sm"
                      onPress={() =>
                        router.push("/settings/reports?report=payroll-register")
                      }
                    />
                  </View>
                );
              }}
            </QueryView>
          ) : (
            <QueryView query={employees}>
              {(rows) => (
                <View style={{ gap: space.sm }}>
                  <Button
                    write
                    label="Add an employee"
                    icon="user-plus"
                    variant="primary"
                    size="sm"
                    onPress={() => router.push("/payroll/employee")}
                  />
                  {rows.map((e, i) => (
                    <ListRow
                      key={e.id}
                      title={e.code ? `${e.name} (${e.code})` : e.name}
                      subtitle={[
                        e.designation,
                        `${formatINR(e.earnings.reduce((s, r) => s + r.amount, 0))} a month`,
                        e.active ? "" : "Switched off",
                        e.leavingDate ? `Left ${e.leavingDate}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      last={i === rows.length - 1}
                      chevron
                      onPress={() =>
                        router.push(`/payroll/employee?id=${e.id}`)
                      }
                    />
                  ))}
                  {!rows.length ? (
                    <EmptyState icon="users" title="No employees yet" />
                  ) : null}
                </View>
              )}
            </QueryView>
          )}
          <Txt variant="caption" tone="body">
            Basic payroll: no PF, ESI or professional tax. Each earning is paid
            for the paid days out of the month&apos;s calendar days. Posting a
            run books Salary against Salary Payable and each deduction&apos;s
            account; paying it clears Salary Payable from cash or bank.
          </Txt>
        </>
      )}
    </Screen>
  );
}
