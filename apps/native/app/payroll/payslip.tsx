import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { monthName, payrollPaid, payslipHtml } from "@repo/core";
import {
  Button,
  FooterBar,
  Header,
  HtmlPreview,
  Screen,
  Txt,
  showError,
} from "@/components";
import { printHtml, sharePdf } from "@/data/print";
import { useEmployees, usePayrollRuns } from "@/data/payrollHooks";
import { useFirm } from "@/data/queries";
import { space } from "@/theme";

/** One employee's payslip for a posted month (doc 37, T48). */
export default function PayslipScreen() {
  const { id, employee } = useLocalSearchParams<{
    id: string;
    employee: string;
  }>();
  const runs = usePayrollRuns();
  const employees = useEmployees();
  const firm = useFirm();
  const [busy, setBusy] = useState(false);
  const run = runs.data?.find((r) => r.id === id);
  const line = run?.lines.find((l) => l.employeeId === employee);
  const html = useMemo(
    () =>
      run && line && firm.data
        ? payslipHtml({
            firm: firm.data,
            run,
            line,
            employee: employees.data?.find((e) => e.id === employee),
            paid: payrollPaid(run).get(line.employeeId) ?? 0,
          })
        : "",
    [run, line, firm.data, employees.data, employee],
  );
  const share = async () => {
    if (!run || !line) return;
    setBusy(true);
    try {
      await sharePdf(
        html,
        `Payslip_${line.employeeName.replace(/[^A-Za-z0-9]+/g, "_")}_${run.month}`,
        `Payslip - ${line.employeeName} - ${monthName(run.month)}`,
      );
    } catch (e) {
      showError("Couldn't share", e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen header={<Header title="Payslip" subtitle="Print or share" />}>
      <View style={{ gap: space.md }}>
        {html ? (
          <HtmlPreview html={html} height={620} pageWidth={800} />
        ) : (
          <Txt tone="body">Preparing the payslip…</Txt>
        )}
        <FooterBar>
          <Button
            label="Print"
            icon="printer"
            disabled={!html}
            onPress={() =>
              void printHtml(html).catch((e) => showError("Couldn't print", e))
            }
          />
          <Button
            label="Share PDF"
            icon="share-2"
            variant="primary"
            disabled={!html}
            loading={busy}
            style={{ flex: 1 }}
            onPress={() => void share()}
          />
        </FooterBar>
      </View>
    </Screen>
  );
}
