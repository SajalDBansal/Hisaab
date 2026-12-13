import { useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { router } from "expo-router";
import { randomUUID } from "expo-crypto";
import type {
  EntryImportBatch,
  EntryImportInput,
  EntryImportKind,
} from "@repo/contracts";
import {
  ENTRY_IMPORT_COLUMNS,
  ENTRY_IMPORT_KINDS,
  ENTRY_IMPORT_LABELS,
  canVoucher,
  entryImportLogCsv,
  entryImportTemplate,
  formatDate,
  today,
} from "@repo/core";
import {
  Badge,
  Button,
  Card,
  Chip,
  ChipRow,
  EmptyState,
  Header,
  KeyValue,
  ListRow,
  Notice,
  QueryView,
  Screen,
  Segmented,
  Txt,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useRefreshAll } from "@/data/queries";
import { useServiceMutation, useServiceQuery } from "@/data/scopedHooks";
import { pickTableFile, saveTableFile } from "@/data/tableFiles";
import { colors, radius, space } from "@/theme";

type Mode = "file" | "grid" | "history";

/** Columns the quick grid shows (the rest stay empty). */
const GRID_COLUMNS: Record<EntryImportKind, string[]> = {
  receipt: ["date", "party", "amount", "mode", "account", "reference"],
  payment: ["date", "party", "amount", "mode", "account", "reference"],
  expense: ["date", "head", "amount", "mode", "account", "narration"],
  journal: ["ref", "date", "account", "debit", "credit", "narration"],
  sale: ["ref", "date", "party", "item", "qty", "rate"],
  purchase: ["ref", "date", "party", "item", "qty", "rate"],
};

const GRID_HINT: Record<EntryImportKind, string> = {
  receipt: "One receipt per row. Mode and account can stay empty for cash.",
  payment: "One payment per row. Mode and account can stay empty for cash.",
  expense: "One expense per row, like Rent or Tea.",
  journal:
    "One line per row; lines with the same ref make one journal and must balance. Accounts: a party, Cash, a bank, Capital, or Expense: Rent.",
  sale: "One item per row; rows with the same ref make one bill.",
  purchase: "One item per row; rows with the same ref make one bill.",
};

const blankRow = (kind: EntryImportKind) =>
  GRID_COLUMNS[kind].map((c) => (c === "date" ? today() : ""));

/**
 * Bulk entries (doc 37, T44/T68): import sales, purchases, receipts,
 * payments, expenses or journals from a CSV or Excel file, or type many at
 * once in a grid. Each row is saved by the same rules as its own screen; a
 * bad row is reported and the rest are saved. The same file again never
 * makes an entry twice.
 */
export default function BulkEntriesScreen() {
  const { role } = useData();
  const kinds = ENTRY_IMPORT_KINDS.filter((k) => canVoucher(role, k, "create"));
  const [mode, setMode] = useState<Mode>("file");
  const [kind, setKind] = useState<EntryImportKind>(
    kinds[2] ?? kinds[0] ?? "receipt",
  );
  const [result, setResult] = useState<EntryImportBatch | null>(null);
  if (!kinds.length)
    return (
      <Screen header={<Header title="Bulk entries" />}>
        <EmptyState
          icon="lock"
          title="Not for your role"
          message="Your role can't make entries in this firm."
        />
      </Screen>
    );
  return (
    <Screen
      header={
        <Header
          title="Bulk entries"
          subtitle="Import a sheet or type many at once"
        />
      }
    >
      <Segmented
        options={[
          { value: "file", label: "Import file" },
          { value: "grid", label: "Quick grid" },
          { value: "history", label: "History" },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setResult(null);
        }}
      />
      {mode !== "history" ? (
        <ChipRow>
          {kinds.map((k) => (
            <Chip
              key={k}
              label={ENTRY_IMPORT_LABELS[k]}
              selected={k === kind}
              onPress={() => {
                setKind(k);
                setResult(null);
              }}
            />
          ))}
        </ChipRow>
      ) : null}
      {mode === "file" ? (
        <FileImport key={kind} kind={kind} onResult={setResult} />
      ) : mode === "grid" ? (
        <QuickGrid key={kind} kind={kind} onResult={setResult} />
      ) : (
        <History onOpen={setResult} />
      )}
      {result ? <ImportLog batch={result} /> : null}
    </Screen>
  );
}

function useRunImport() {
  const refresh = useRefreshAll();
  return useServiceMutation({
    mutationFn: (
      services,
      input: { body: EntryImportInput; requestKey: string },
    ) => services.entryImportService.run(input.body, input.requestKey),
    onSuccess: refresh,
  });
}

function FileImport({
  kind,
  onResult,
}: {
  kind: EntryImportKind;
  onResult: (batch: EntryImportBatch | null) => void;
}) {
  const run = useRunImport();
  const [file, setFile] = useState<{ name: string; rows: string[][] } | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const template = entryImportTemplate(kind);
  const guard = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "That didn't work. Try again.",
      );
    } finally {
      busy.current = false;
    }
  };
  const columns = ENTRY_IMPORT_COLUMNS[kind];
  return (
    <View style={{ gap: space.md }}>
      <Card>
        <View style={{ gap: space.sm }}>
          <Txt variant="label">Columns</Txt>
          <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
            {columns
              .map((c) => (c.required ? `${c.label}*` : c.label))
              .join(", ")}
          </Txt>
          <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
            {GRID_HINT[kind]} Names must match your parties, items and accounts.
            Dates like 05-04-2026; amounts in rupees. Up to 500 rows.
          </Txt>
          <View
            style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}
          >
            <Button
              label="CSV template"
              icon="download"
              size="sm"
              onPress={() =>
                void guard(() => saveTableFile(template.csvName, template.csv))
              }
            />
            <Button
              label="Excel template"
              icon="download"
              size="sm"
              onPress={() =>
                void guard(() =>
                  saveTableFile(template.xlsxName, template.xlsx()),
                )
              }
            />
          </View>
        </View>
      </Card>
      <Button
        label="Choose CSV or Excel file"
        icon="upload"
        onPress={() =>
          void guard(async () => {
            const picked = await pickTableFile();
            if (!picked) return;
            onResult(null);
            setFile(picked);
          })
        }
      />
      {file ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <KeyValue label="File" value={file.name} />
            <KeyValue
              label="Rows below the header"
              value={String(Math.max(0, file.rows.length - 1))}
            />
            <SheetPreview rows={file.rows.slice(0, 6)} />
            <Button
              label={
                run.isPending
                  ? "Importing..."
                  : `Import ${ENTRY_IMPORT_LABELS[kind].toLowerCase()}`
              }
              icon="check"
              variant="primary"
              disabled={run.isPending}
              onPress={() =>
                void guard(async () => {
                  const batch = await run.mutateAsync({
                    body: {
                      kind,
                      source: "file",
                      fileName: file.name.slice(0, 120),
                      rows: file.rows,
                    },
                    // Files are known by their content; the key only guards retries.
                    requestKey: randomUUID(),
                  });
                  onResult(batch);
                })
              }
            />
          </View>
        </Card>
      ) : null}
      {problem ? <Notice tone="warn" text={problem} /> : null}
    </View>
  );
}

function SheetPreview({ rows }: { rows: string[][] }) {
  return (
    <ScrollView horizontal style={{ flexGrow: 0 }}>
      <View>
        {rows.map((row, r) => (
          <View
            key={r}
            style={{
              flexDirection: "row",
              backgroundColor: r === 0 ? colors.surfaceSoft : undefined,
              borderBottomWidth: 1,
              borderBottomColor: colors.hairline,
            }}
          >
            {row.map((cell, c) => (
              <Txt
                key={c}
                variant={r === 0 ? "label" : "small"}
                numberOfLines={1}
                style={{ width: 110, padding: space.xs }}
              >
                {cell || "-"}
              </Txt>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function QuickGrid({
  kind,
  onResult,
}: {
  kind: EntryImportKind;
  onResult: (batch: EntryImportBatch | null) => void;
}) {
  const run = useRunImport();
  const columns = GRID_COLUMNS[kind];
  const [rows, setRows] = useState<string[][]>(() =>
    Array.from({ length: 5 }, () => blankRow(kind)),
  );
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  // Kept until a save succeeds, so a retry after a lost reply saves nothing twice.
  const key = useRef(randomUUID());
  const busy = useRef(false);
  const filled = rows.filter((r) =>
    r.some((cell, i) => columns[i] !== "date" && cell.trim() !== ""),
  );
  const set = (r: number, c: number, value: string) =>
    setRows((prev) =>
      prev.map((row, i) =>
        i === r ? row.map((cell, j) => (j === c ? value : cell)) : row,
      ),
    );
  const save = async () => {
    if (busy.current || !filled.length) return;
    busy.current = true;
    setProblem(null);
    try {
      const batch = await run.mutateAsync({
        body: {
          kind,
          source: "grid",
          fileName: `Quick grid ${formatDate(today())}`,
          rows: [columns, ...filled],
        },
        requestKey: key.current,
      });
      key.current = randomUUID();
      onResult(batch);
      // Saved rows leave the grid; rows with a problem stay to be fixed.
      const failed = new Set(
        batch.rows.filter((r) => r.status === "failed").flatMap((r) => r.rows),
      );
      const keep = filled.filter((_, i) => failed.has(i + 2));
      const nextErrors: Record<number, string> = {};
      batch.rows.forEach((r) => {
        if (r.status !== "failed") return;
        r.rows.forEach((rowNo) => {
          const at = filled
            .map((_, i) => i + 2)
            .filter((n) => failed.has(n))
            .indexOf(rowNo);
          if (at >= 0) nextErrors[at] = gridMessage(r.message);
        });
      });
      setErrors(nextErrors);
      setRows([
        ...keep,
        ...Array.from({ length: Math.max(1, 5 - keep.length) }, () =>
          blankRow(kind),
        ),
      ]);
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "That didn't work. Try again.",
      );
    } finally {
      busy.current = false;
    }
  };
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
        {GRID_HINT[kind]}
      </Txt>
      <ScrollView horizontal style={{ flexGrow: 0 }}>
        <View style={{ gap: space.xs }}>
          <View style={{ flexDirection: "row", gap: space.xs }}>
            <Txt variant="label" style={{ width: 24 }}>
              #
            </Txt>
            {columns.map((c) => (
              <Txt key={c} variant="label" style={{ width: CELL }}>
                {c}
              </Txt>
            ))}
          </View>
          {rows.map((row, r) => (
            <View key={r} style={{ gap: 2 }}>
              <View style={{ flexDirection: "row", gap: space.xs }}>
                <Txt
                  variant="small"
                  tone="body"
                  style={{ width: 24, paddingTop: 8 }}
                >
                  {r + 1}
                </Txt>
                {row.map((cell, c) => (
                  <TextInput
                    key={c}
                    value={cell}
                    onChangeText={(v) => set(r, c, v)}
                    placeholder={columns[c]}
                    placeholderTextColor={colors.mute}
                    accessibilityLabel={`Row ${r + 1} ${columns[c]}`}
                    keyboardType={
                      ["amount", "debit", "credit", "qty", "rate"].includes(
                        columns[c] ?? "",
                      )
                        ? "decimal-pad"
                        : "default"
                    }
                    style={{
                      width: CELL,
                      borderWidth: 1,
                      borderColor: errors[r] ? colors.badText : colors.hairline,
                      borderRadius: radius.sm,
                      paddingHorizontal: 6,
                      paddingVertical: 6,
                      color: colors.ink,
                      backgroundColor: colors.canvas,
                      fontSize: 14,
                    }}
                  />
                ))}
              </View>
              {errors[r] ? (
                <Txt
                  variant="small"
                  style={{ color: colors.badText, marginLeft: 28 }}
                >
                  {errors[r]}
                </Txt>
              ) : null}
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
        <Button
          label="Add row"
          icon="plus"
          size="sm"
          onPress={() => setRows((prev) => [...prev, blankRow(kind)])}
        />
        <Button
          label="Clear"
          icon="x"
          size="sm"
          onPress={() => {
            setRows(Array.from({ length: 5 }, () => blankRow(kind)));
            setErrors({});
            key.current = randomUUID();
          }}
        />
      </View>
      <Button
        label={
          run.isPending
            ? "Saving..."
            : `Save ${filled.length} ${filled.length === 1 ? "row" : "rows"}`
        }
        icon="check"
        variant="primary"
        disabled={run.isPending || !filled.length}
        onPress={() => void save()}
      />
      {problem ? <Notice tone="warn" text={problem} /> : null}
    </View>
  );
}

const CELL = 120;

/** Row numbers in messages count a header row the grid doesn't have. */
const gridMessage = (message: string | null) =>
  (message ?? "Not saved.").replace(/^Row d+: /, "");

function History({ onOpen }: { onOpen: (batch: EntryImportBatch) => void }) {
  const list = useServiceQuery({
    queryKey: ["entry-imports"],
    queryFn: (services) => services.entryImportService.list(),
  });
  const open = useServiceMutation({
    mutationFn: (services, id: string) => services.entryImportService.get(id),
  });
  return (
    <QueryView query={list}>
      {(batches) =>
        batches.length ? (
          <Card>
            {batches.map((b, i) => (
              <ListRow
                key={b.id}
                title={`${ENTRY_IMPORT_LABELS[b.kind]} · ${b.fileName}`}
                subtitle={`${new Date(b.createdAt).toLocaleString()} · ${b.createdByName}`}
                right={
                  <Badge
                    label={`${b.createdCount} made${b.failedCount ? `, ${b.failedCount} not` : ""}`}
                    tone={b.failedCount ? "warn" : "ok"}
                  />
                }
                chevron
                last={i === batches.length - 1}
                onPress={() =>
                  void open.mutateAsync(b.id).then(onOpen, () => undefined)
                }
              />
            ))}
          </Card>
        ) : (
          <EmptyState
            icon="upload"
            title="No imports yet"
            message="Imported files and quick-grid saves show up here with what each row made."
          />
        )
      }
    </QueryView>
  );
}

const STATUS: Record<
  EntryImportBatch["rows"][number]["status"],
  { label: string; tone: "ok" | "neutral" | "bad" }
> = {
  created: { label: "Made", tone: "ok" },
  skipped: { label: "Already imported", tone: "neutral" },
  failed: { label: "Not imported", tone: "bad" },
};

function ImportLog({ batch }: { batch: EntryImportBatch }) {
  // The grid has no header row: its lines count from 1.
  const grid = batch.source === "grid";
  const made = batch.rows.filter((r) => r.status === "created").length;
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="heading">Result</Txt>
      <Notice
        tone={batch.rows.some((r) => r.status === "failed") ? "warn" : "info"}
        text={`${made} made now, ${batch.skippedCount} already imported earlier, ${batch.rows.filter((r) => r.status === "failed").length} not imported.`}
      />
      <Card>
        {batch.rows.map((r, i) => (
          <Pressable
            key={r.key}
            disabled={!r.voucherId}
            onPress={() =>
              r.voucherId && router.push(`/voucher/${r.voucherId}`)
            }
            style={{
              paddingVertical: space.sm,
              borderBottomWidth: i === batch.rows.length - 1 ? 0 : 1,
              borderBottomColor: colors.hairline,
              gap: 2,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space.sm,
              }}
            >
              <Txt
                variant="label"
                style={{ flex: 1, flexShrink: 1 }}
                numberOfLines={1}
              >
                {`${grid ? "Line" : "Row"} ${r.rows.map((n) => (grid ? n - 1 : n)).join(", ")}${r.label ? ` · ${r.label}` : ""}`}
              </Txt>
              <Badge
                label={STATUS[r.status].label}
                tone={STATUS[r.status].tone}
              />
            </View>
            <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
              {r.voucherNumber ??
                (grid ? gridMessage(r.message) : r.message) ??
                ""}
            </Txt>
          </Pressable>
        ))}
      </Card>
      <Button
        label="Download log (CSV)"
        icon="download"
        size="sm"
        onPress={() =>
          void saveTableFile(
            `hisaab-${batch.kind}-import-log.csv`,
            entryImportLogCsv(batch.rows),
          )
        }
      />
    </View>
  );
}
