import { useState } from "react";
import { View } from "react-native";
import {
  financialYear,
  today,
  type Firm,
  type TallyExportPart,
} from "@repo/core";
import {
  Button,
  Card,
  DateField,
  Header,
  Notice,
  QueryView,
  Screen,
  Segmented,
  Txt,
} from "@/components";
import { useFirm, useTallyExport } from "@/data/queries";
import { saveXmlFile } from "@/data/reportFile";
import { space } from "@/theme";

const howTo =
  "In TallyPrime: create (or open) the company with the same name as this firm, then Import → Masters for the masters file, or Import → Transactions for vouchers. Import masters before vouchers, or choose “Both” for one file.";

/** Tally XML export (doc 37, T66). */
export default function TallyExportScreen() {
  const firm = useFirm();
  return (
    <Screen
      header={<Header title="Export to Tally" subtitle={firm.data?.name} />}
    >
      <QueryView query={firm}>
        {(f) => <TallyForm key={f.id} firm={f} />}
      </QueryView>
    </Screen>
  );
}

function TallyForm({ firm }: { firm: Firm }) {
  const now = today();
  const fyStart = financialYear(now).start;
  const [from, setFrom] = useState(
    fyStart < firm.fyStart ? firm.fyStart : fyStart,
  );
  const [to, setTo] = useState(now);
  const [part, setPart] = useState<TallyExportPart>("both");
  const exporter = useTallyExport();
  const [result, setResult] = useState<{
    problem?: string;
    saved?: string;
    warnings?: string[];
  } | null>(null);

  const download = async () => {
    setResult(null);
    try {
      const made = await exporter.mutateAsync({ from, to, part });
      await saveXmlFile(made.fileName, made.xml);
      setResult({
        saved: `Saved ${made.fileName}.xml · ${made.masters} masters, ${made.vouchers} vouchers`,
        warnings: made.warnings,
      });
    } catch (error) {
      setResult({
        problem:
          error instanceof Error
            ? error.message
            : "Couldn't make the file. Please try again.",
      });
    }
  };

  return (
    <View style={{ gap: space.lg }}>
      <Notice tone="info" text={howTo} />
      <Card style={{ gap: space.md }}>
        <View style={{ gap: space.sm }}>
          <Txt variant="label">What to export</Txt>
          <Segmented
            options={[
              { value: "both", label: "Both" },
              { value: "masters", label: "Masters" },
              { value: "vouchers", label: "Vouchers" },
            ]}
            value={part}
            onChange={setPart}
          />
        </View>
        {part !== "masters" && (
          <View style={{ flexDirection: "row", gap: space.md }}>
            <View style={{ flex: 1 }}>
              <DateField
                label="From"
                value={from}
                max={to}
                onChange={setFrom}
              />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="To" value={to} min={from} onChange={setTo} />
            </View>
          </View>
        )}
        <Txt variant="caption" tone="body">
          Masters are the ledgers (parties with GSTIN and state, cash and bank,
          sales, purchase, GST and expense ledgers), units and stock items with
          HSN, GST rate and opening balances. Vouchers are the posted sales,
          purchases, returns, receipts, payments, expenses, contras and journals
          in the period, with items and bill references.
        </Txt>
        <Button
          label="Download Tally XML"
          icon="download"
          variant="primary"
          block
          loading={exporter.isPending}
          disabled={exporter.isPending}
          onPress={() => void download()}
        />
        {result?.problem ? (
          <Txt variant="small" tone="give">
            {result.problem}
          </Txt>
        ) : null}
        {result?.saved ? (
          <Txt variant="caption" tone="body">
            {result.saved}
          </Txt>
        ) : null}
        {result?.warnings?.length ? (
          <Notice
            text={[
              "Check in Tally:",
              ...result.warnings.map((w) => `• ${w}`),
            ].join("\n")}
          />
        ) : null}
      </Card>
    </View>
  );
}
