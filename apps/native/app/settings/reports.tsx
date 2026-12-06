import { useMemo, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { usePayrollOn } from "@/data/payrollHooks";
import { View } from "react-native";
import { ReportRequest as RequestSchema } from "@repo/contracts";
import {
  DEFAULT_INTEREST_RATE,
  DEFAULT_MSME_INTEREST_RATE,
  REPORT_IDS,
  REPORTS,
  PARENT_GROUP_REPORTS,
  COST_REPORTS,
  PAYROLL_REPORTS,
  addDays,
  canSeeCosts,
  financialYear,
  periodRange,
  reportHtml,
  today,
  type Firm,
  type ReportDocument,
  type ReportId,
  type ReportRequest,
} from "@repo/core";
import {
  Button,
  Checkbox,
  DateField,
  Header,
  HtmlPreview,
  PickerSheet,
  QueryView,
  Screen,
  TaxScopeFilter,
  Segmented,
  SelectField,
  TextField,
  Txt,
  Chip,
  ChipRow,
  type PickerOption,
} from "@/components";

/** Reports that take a yearly interest rate, with the rate they start at. */
const RATE_DEFAULTS: Partial<Record<ReportId, number>> = {
  "interest-calculator": DEFAULT_INTEREST_RATE,
  "msme-payables": DEFAULT_MSME_INTEREST_RATE,
};

/** Reports whose party filter lists only customers, or only suppliers. */
const CUSTOMER_REPORTS: ReportId[] = [
  "receivables",
  "interest-calculator",
  "customer-tracking",
  "sales-by-party",
  "sales-by-item",
  "estimates-register",
  "proformas-register",
  "sales-orders-register",
  "delivery-notes-register",
  "sales-by-salesperson",
  "sales-orders-by-salesperson",
];
const SUPPLIER_REPORTS: ReportId[] = [
  "payables",
  "itc-at-risk",
  "msme-payables",
  "purchases-by-party",
  "purchases-by-item",
  "purchase-orders-register",
];
import { useData } from "@/data/DataProvider";
import { useChart, useExportReport, useFirm, useParties } from "@/data/queries";
import { saveReportFile, type ReportFormat } from "@/data/reportFile";
import { ReportPreferencesControls } from "@/data/reportPreferencesControls";
import { space } from "@/theme";

function periodOptions(firm: Firm) {
  const now = today();
  const fy = financialYear(now);
  const previous = financialYear(addDays(fy.start, -1));
  return [
    { id: "today", title: "Today", from: now, to: now },
    { id: "month", title: "This month", ...periodRange("this-month", now) },
    {
      id: "last-month",
      title: "Last month",
      ...periodRange("last-month", now),
    },
    { id: "fy", title: `FY ${fy.label}`, from: fy.start, to: now },
    {
      id: "previous-fy",
      title: `FY ${previous.label}`,
      from: previous.start,
      to: previous.end,
    },
  ]
    .filter((p) => p.to >= firm.fyStart)
    .map((p) => ({
      ...p,
      from: p.from < firm.fyStart ? firm.fyStart : p.from,
    }));
}

/** Keep all options and the preview local to the selected firm. */
export default function DownloadReportsScreen() {
  const firm = useFirm();
  return (
    <Screen
      header={<Header title="Download reports" subtitle={firm.data?.name} />}
    >
      <QueryView query={firm}>
        {(f) => <ReportForm key={f.id} firm={f} />}
      </QueryView>
    </Screen>
  );
}

const isReportId = (id: string | undefined): id is ReportId =>
  !!id && (REPORT_IDS as readonly string[]).includes(id);

function ReportForm({ firm }: { firm: Firm }) {
  // Opened from a Home card with ?report=… (doc 37, T63)
  const params = useLocalSearchParams<{ report?: string }>();
  const chart = useChart();
  const parties = useParties();
  const exporter = useExportReport();
  // Reports built on stock cost are hidden from roles that can't see costs.
  const { role } = useData();
  const costs = canSeeCosts(role);
  // Salaries only while payroll is on and for the accounts right (doc 37, T48).
  const payroll = usePayrollOn();
  const periods = useMemo(() => periodOptions(firm), [firm]);
  const initial = periods.find((p) => p.id === "fy")!;
  const [request, setRequest] = useState<ReportRequest>({
    tax: "all",
    report: isReportId(params.report) ? params.report : "trial-balance",
    from: initial.from,
    to: initial.to,
    includeNarration: true,
    includeZeroBalances: false,
  });
  const [period, setPeriod] = useState("fy");
  const [format, setFormat] = useState<ReportFormat>("pdf");
  const [rateText, setRateText] = useState("18");
  const [picker, setPicker] = useState<
    "report" | "period" | "account" | "party" | null
  >(null);
  const [preview, setPreview] = useState<ReportDocument | null>(null);
  const [busy, setBusy] = useState<"preview" | "download" | null>(null);
  const [problem, setProblem] = useState("");
  const definition = REPORTS[request.report];
  const update = (patch: Partial<ReportRequest>) => {
    setRequest((current) => ({ ...current, ...patch }));
    setPreview(null);
    setProblem("");
  };
  const accountOptions: PickerOption[] = (chart.data ?? [])
    .flatMap((g) => g.accounts)
    .filter(
      (a) =>
        definition.accounts === "all" ||
        a.group ===
          (definition.accounts === "cash" ? "Cash-in-hand" : "Bank Accounts"),
    )
    .map((a) => ({ id: a.key, title: a.name, subtitle: a.group }));
  const partyOptions = (parties.data ?? [])
    .map((p) => p.party)
    .filter((p) =>
      CUSTOMER_REPORTS.includes(request.report)
        ? p.type === "customer"
        : SUPPLIER_REPORTS.includes(request.report)
          ? p.type === "supplier"
          : true,
    )
    .map((p) => ({ id: p.id, title: p.name }));
  const options: PickerOption[] =
    picker === "report"
      ? REPORT_IDS.filter(
          (id) =>
            (costs || !COST_REPORTS.includes(id)) &&
            (payroll || !PAYROLL_REPORTS.includes(id)),
        ).map((id) => ({
          id,
          title: REPORTS[id].title,
          subtitle: REPORTS[id].category,
        }))
      : picker === "period"
        ? [...periods, { id: "custom", title: "Custom dates" }]
        : picker === "account"
          ? [{ id: "", title: "All accounts" }, ...accountOptions]
          : [{ id: "", title: "All parties" }, ...partyOptions];

  const select = (id: string) => {
    if (picker === "report")
      update({
        report: id as ReportId,
        accountKey: undefined,
        partyId: undefined,
        // Only these reports take a rate; the server refuses it elsewhere.
        interestRate: RATE_DEFAULTS[id as ReportId],
        // Likewise only the expiring items report takes days ahead.
        expiryDays:
          id === "expiring-items" ? (request.expiryDays ?? 30) : undefined,
        // Variants on the parent row (doc 37, T35): by-item and stock reports only.
        groupByParent: PARENT_GROUP_REPORTS.includes(id as ReportId)
          ? request.groupByParent
          : undefined,
      });
    if (picker === "report" && RATE_DEFAULTS[id as ReportId] !== undefined)
      setRateText(String(RATE_DEFAULTS[id as ReportId]));
    if (picker === "account") update({ accountKey: id || undefined });
    if (picker === "party") update({ partyId: id || undefined });
    if (picker === "period") {
      setPeriod(id);
      const range = periods.find((p) => p.id === id);
      if (range) update({ from: range.from, to: range.to });
    }
    setPicker(null);
  };

  const generate = async (action: "preview" | "download") => {
    setProblem("");
    const parsed = RequestSchema.safeParse({
      ...request,
      from: definition.asOf ? firm.fyStart : request.from,
    });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0].message);
      return;
    }
    setBusy(action);
    try {
      const report = await exporter.mutateAsync(parsed.data);
      setPreview(report);
      if (action === "download") await saveReportFile(report, format);
    } catch (error) {
      setProblem(
        error instanceof Error
          ? error.message
          : "Couldn't create the report. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  };
  const html = useMemo(() => (preview ? reportHtml(preview) : ""), [preview]);

  return (
    <View
      style={{
        gap: space.xl,
        width: "100%",
        maxWidth: 960,
        alignSelf: "center",
      }}
    >
      <ReportPreferencesControls
        firmId={firm.id}
        value={{ kind: "report", request, format }}
        disabled={!!busy}
        onLoad={(filter) => {
          if (filter.kind !== "report") return;
          setRequest(filter.request);
          if (filter.request.interestRate !== undefined)
            setRateText(String(filter.request.interestRate));
          setFormat(filter.format);
          setPeriod("custom");
          setPreview(null);
          setProblem("");
        }}
      />
      <View
        pointerEvents={busy ? "none" : "auto"}
        style={{ gap: space.lg, opacity: busy ? 0.65 : 1 }}
      >
        <SelectField
          label="Report"
          value={definition.title}
          onPress={() => setPicker("report")}
        />
        <TaxScopeFilter
          value={request.tax ?? "all"}
          onChange={(tax) => update({ tax })}
        />
        <SelectField
          label="Period"
          value={periods.find((p) => p.id === period)?.title ?? "Custom dates"}
          onPress={() => setPicker("period")}
        />
        <View style={{ flexDirection: "row", gap: space.md }}>
          {!definition.asOf && (
            <View style={{ flex: 1 }}>
              <DateField
                label="From"
                value={request.from}
                min={firm.fyStart}
                max={today()}
                onChange={(from) => {
                  setPeriod("custom");
                  update({ from });
                }}
              />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <DateField
              label={definition.asOf ? "As at" : "To"}
              value={request.to}
              min={firm.fyStart}
              max={today()}
              onChange={(to) => {
                setPeriod("custom");
                update({ to });
              }}
            />
          </View>
        </View>
        {definition.accounts && (
          <SelectField
            label="Account"
            value={
              accountOptions.find((a) => a.id === request.accountKey)?.title ??
              "All accounts"
            }
            onPress={() => setPicker("account")}
          />
        )}
        {RATE_DEFAULTS[request.report] !== undefined && (
          <TextField
            label={
              request.report === "msme-payables"
                ? "Interest rate (% a year, 3 × RBI bank rate)"
                : "Interest rate (% a year)"
            }
            value={rateText}
            keyboardType="decimal-pad"
            onChangeText={(text) => {
              const clean = text.replace(/[^0-9.]/g, "").slice(0, 5);
              setRateText(clean);
              const rate = Number(clean);
              if (clean && Number.isFinite(rate) && rate <= 60)
                update({ interestRate: rate });
            }}
          />
        )}
        {request.report === "expiring-items" && (
          <View style={{ gap: space.sm }}>
            <Txt variant="label" tone="charcoal">
              Expired, and expiring within
            </Txt>
            <ChipRow>
              {[7, 30, 60, 90].map((days) => (
                <Chip
                  key={days}
                  label={`${days} days`}
                  selected={(request.expiryDays ?? 30) === days}
                  onPress={() => update({ expiryDays: days })}
                />
              ))}
            </ChipRow>
          </View>
        )}
        {definition.parties && (
          <SelectField
            label="Party"
            value={
              partyOptions.find((p) => p.id === request.partyId)?.title ??
              "All parties"
            }
            onPress={() => setPicker("party")}
          />
        )}
        {((definition.accounts && chart.isError) ||
          (definition.parties && parties.isError)) && (
          <Button
            label="Retry account and party lists"
            icon="refresh-cw"
            onPress={() => {
              void chart.refetch();
              void parties.refetch();
            }}
          />
        )}
        <View style={{ gap: space.sm }}>
          <Txt variant="label">File format</Txt>
          <Segmented
            options={[
              { value: "pdf", label: "PDF" },
              { value: "xlsx", label: "Excel" },
              { value: "csv", label: "CSV" },
            ]}
            value={format}
            onChange={setFormat}
          />
        </View>
        <View>
          {(definition.accounts ||
            [
              "daybook",
              "journal",
              "sales-register",
              "purchase-register",
              "credit-notes",
              "debit-notes",
              "receipts",
              "payments",
            ].includes(request.report)) && (
            <Checkbox
              label="Include narration"
              checked={request.includeNarration}
              onChange={(includeNarration) => update({ includeNarration })}
            />
          )}
          {PARENT_GROUP_REPORTS.includes(request.report) && (
            <Checkbox
              label="Variants on their parent's row"
              note="Sizes, colours and other variants of an item add up to one row."
              checked={!!request.groupByParent}
              onChange={(groupByParent) => update({ groupByParent })}
            />
          )}
          {definition.zeroBalances && (
            <Checkbox
              label={
                request.report === "stock"
                  ? "Include zero-stock items"
                  : "Include inactive / zero-balance accounts"
              }
              checked={request.includeZeroBalances}
              onChange={(includeZeroBalances) =>
                update({ includeZeroBalances })
              }
            />
          )}
        </View>
      </View>
      {problem ? (
        <Txt tone="give" variant="small">
          {problem}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Button
          label="Preview"
          icon="eye"
          block
          loading={busy === "preview"}
          disabled={!!busy}
          onPress={() => void generate("preview")}
        />
        <Button
          label="Download"
          icon="download"
          block
          variant="primary"
          loading={busy === "download"}
          disabled={!!busy}
          onPress={() => void generate("download")}
        />
      </View>
      {preview && (
        <View style={{ gap: space.md }}>
          <Txt variant="heading">{preview.title}</Txt>
          <Txt variant="small" tone="body">
            {preview.period}
          </Txt>
          {preview.notes
            .filter((note) => note.startsWith("WARNING:"))
            .map((note) => (
              <Txt key={note} variant="small" tone="give">
                {note}
              </Txt>
            ))}
          <HtmlPreview
            html={html}
            height={480}
            pageWidth={
              preview.sections.some((s) => s.columns.length > 5) ? 1120 : 800
            }
          />
        </View>
      )}
      <PickerSheet
        visible={!!picker}
        title={
          picker === "report"
            ? "Select report"
            : picker === "period"
              ? "Select period"
              : picker === "account"
                ? "Select account"
                : "Select party"
        }
        options={options}
        onSelect={select}
        onClose={() => setPicker(null)}
      />
    </View>
  );
}
