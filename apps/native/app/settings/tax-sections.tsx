import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  DEFAULT_TAX_SECTIONS,
  can,
  taxSectionsProblem,
  type TaxSection,
  type TaxSectionKind,
} from "@repo/core";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  ChipRow,
  Header,
  Notice,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useSaveTaxSections, useTaxSections } from "@/data/queries";
import { space } from "@/theme";

/**
 * TDS and TCS sections (doc 37, T29): the codes, default rates and thresholds
 * offered on payments, receipts and sales. Rates change with each Budget, so
 * the list is editable; a switched-off section stays on saved entries.
 */
export default function TaxSectionsScreen() {
  const saved = useTaxSections();
  return (
    <Screen
      header={
        <Header title="TDS and TCS" subtitle="Sections, rates and limits" />
      }
    >
      <QueryView query={saved}>{(s) => <Editor saved={s} />}</QueryView>
    </Screen>
  );
}

type Draft = TaxSection & { rateText: string };
const toDraft = (s: TaxSection): Draft => ({ ...s, rateText: String(s.rate) });

function Editor({
  saved,
}: {
  saved: { sections: TaxSection[]; version: number };
}) {
  const { role } = useData();
  const canEdit = !!role && can(role, "settings");
  const save = useSaveTaxSections();
  const [rows, setRows] = useState<Draft[]>(saved.sections.map(toDraft));
  useEffect(() => setRows(saved.sections.map(toDraft)), [saved.sections]);
  const [kind, setKind] = useState<TaxSectionKind>("tds");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const sections: TaxSection[] = rows.map(({ rateText, ...s }) => ({
    ...s,
    rate: Number(rateText),
  }));
  const problem = taxSectionsProblem(sections);
  const patch = (index: number, change: Partial<Draft>) =>
    setRows((r) =>
      r.map((row, i) => (i === index ? { ...row, ...change } : row)),
    );
  const group = (k: TaxSectionKind) => (
    <Card key={k}>
      <View style={{ gap: space.md }}>
        <Txt variant="heading">
          {k === "tds"
            ? "TDS: tax deducted at source"
            : "TCS: tax collected at source"}
        </Txt>
        {rows.map((row, index) =>
          row.kind !== k ? null : (
            <View key={`${row.kind}:${index}`} style={{ gap: space.xs }}>
              <View
                style={{
                  flexDirection: "row",
                  gap: space.sm,
                  alignItems: "flex-end",
                }}
              >
                <View style={{ flex: 1 }}>
                  <Txt variant="bodyStrong">
                    {row.section} · {row.label}
                  </Txt>
                  {row.threshold ? (
                    <Txt variant="caption" tone="body">
                      {row.threshold}
                    </Txt>
                  ) : null}
                </View>
                <View style={{ width: 90 }}>
                  <TextField
                    label="Rate %"
                    value={row.rateText}
                    keyboardType="decimal-pad"
                    editable={canEdit}
                    onChangeText={(t) =>
                      patch(index, { rateText: t.replace(/[^0-9.]/g, "") })
                    }
                  />
                </View>
              </View>
              <Checkbox
                label="Offer on entries"
                checked={row.active}
                onChange={
                  canEdit ? (active) => patch(index, { active }) : () => {}
                }
              />
            </View>
          ),
        )}
      </View>
    </Card>
  );
  return (
    <View style={{ gap: space.lg }}>
      <Txt variant="small" tone="body">
        Rates and limits change with each Budget. Check them and edit here; an
        entry can still use another rate.
      </Txt>
      {group("tds")}
      {group("tcs")}
      {canEdit ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <Txt variant="heading">Add a section</Txt>
            <ChipRow>
              <Chip
                label="TDS"
                selected={kind === "tds"}
                onPress={() => setKind("tds")}
              />
              <Chip
                label="TCS"
                selected={kind === "tcs"}
                onPress={() => setKind("tcs")}
              />
            </ChipRow>
            <TextField
              label="Section, e.g. 194O"
              value={code}
              onChangeText={setCode}
            />
            <TextField
              label="What it is for"
              value={label}
              onChangeText={setLabel}
            />
            <Button
              label="Add"
              icon="plus"
              disabled={!code.trim() || !label.trim()}
              onPress={() => {
                setRows((r) => [
                  ...r,
                  toDraft({
                    kind,
                    section: code.trim().toUpperCase(),
                    label: label.trim(),
                    rate: 0,
                    threshold: "",
                    active: true,
                  }),
                ]);
                setCode("");
                setLabel("");
              }}
            />
          </View>
        </Card>
      ) : null}
      {problem ? <Notice text={problem} /> : null}
      {canEdit ? (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button
            label="Common sections"
            icon="rotate-ccw"
            onPress={() => setRows(DEFAULT_TAX_SECTIONS.map(toDraft))}
          />
          <Button
            write
            label="Save"
            icon="check"
            variant="primary"
            style={{ flex: 1 }}
            disabled={!!problem}
            loading={save.isPending}
            onPress={async () => {
              try {
                await save.mutateAsync({ sections, version: saved.version });
              } catch (e) {
                showError("Couldn't save", e);
              }
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
