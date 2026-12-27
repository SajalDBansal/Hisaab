import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import {
  KNOWN_BANKS,
  STATEMENT_FIELDS,
  STATEMENT_FIELD_LABELS,
  formatDate,
  formatINR,
  guessStatementMapping,
  mappingProblem,
  readStatement,
  type StatementField,
  type StatementMapping,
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
  PickerSheet,
  QueryView,
  Screen,
  SelectField,
  Txt,
} from "@/components";
import { useLedgers, useRefreshAll } from "@/data/queries";
import { useServiceMutation, useServiceQuery } from "@/data/scopedHooks";
import { pickTableFile } from "@/data/tableFiles";
import { space } from "@/theme";

/**
 * Bank statements (doc 37, T45): upload the bank's CSV or Excel statement
 * for a bank account, check the columns, and match its lines with the books.
 * PDF statements are not read; download CSV or Excel from net banking.
 */
export default function BankStatementsScreen() {
  const params = useLocalSearchParams<{ ledger?: string }>();
  const ledgers = useLedgers();
  const banks = (ledgers.data ?? []).filter((l) => l.ledger.kind === "bank");
  const [chosen, setChosen] = useState<string | undefined>(params.ledger);
  const ledgerId = chosen ?? banks[0]?.ledger.id;
  return (
    <Screen
      header={
        <Header
          title="Bank statements"
          subtitle="Upload a statement and match it with the books"
        />
      }
    >
      <QueryView query={ledgers}>
        {() =>
          !banks.length || !ledgerId ? (
            <EmptyState
              icon="credit-card"
              title="No bank account yet"
              message="Add a bank account to upload its statements."
            />
          ) : (
            <View style={{ gap: space.md }}>
              <ChipRow>
                {banks.map((b) => (
                  <Chip
                    key={b.ledger.id}
                    label={b.ledger.shortName || b.ledger.name}
                    selected={b.ledger.id === ledgerId}
                    onPress={() => setChosen(b.ledger.id)}
                  />
                ))}
              </ChipRow>
              <Upload key={ledgerId} ledgerId={ledgerId} />
              <Statements ledgerId={ledgerId} />
            </View>
          )
        }
      </QueryView>
    </Screen>
  );
}

function Upload({ ledgerId }: { ledgerId: string }) {
  const refresh = useRefreshAll();
  const upload = useServiceMutation({
    mutationFn: (
      services,
      input: Parameters<typeof services.bankStatementService.upload>[0],
    ) => services.bankStatementService.upload(input),
    onSuccess: refresh,
  });
  const [file, setFile] = useState<{ name: string; rows: string[][] } | null>(
    null,
  );
  const [mapping, setMapping] = useState<StatementMapping | null>(null);
  const [picking, setPicking] = useState<StatementField | "header" | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const read = useMemo(
    () => (file && mapping ? readStatement(file.rows, mapping) : null),
    [file, mapping],
  );
  const header = file && mapping ? (file.rows[mapping.headerRow] ?? []) : [];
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
  const columnName = (i: number | undefined) =>
    i === undefined ? "Not in this file" : header[i] || `Column ${i + 1}`;
  const mapProblem = mapping ? mappingProblem(mapping) : "";
  const moneyIn = read?.lines.reduce((s, l) => s + l.credit, 0) ?? 0;
  const moneyOut = read?.lines.reduce((s, l) => s + l.debit, 0) ?? 0;
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
        {`Download the statement from net banking as CSV or Excel (.xlsx). Columns are found for ${KNOWN_BANKS.join(", ")}; check them below. PDF statements can't be read.`}
      </Txt>
      <Button
        label="Choose statement (CSV or Excel)"
        icon="upload"
        onPress={() =>
          void guard(async () => {
            const picked = await pickTableFile();
            if (!picked) return;
            setFile(picked);
            setMapping(guessStatementMapping(picked.rows));
          })
        }
      />
      {file && mapping ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <KeyValue label="File" value={file.name} />
            <SelectField
              label="Header row"
              value={`Row ${mapping.headerRow + 1}: ${header.filter(Boolean).slice(0, 3).join(", ")}`}
              onPress={() => setPicking("header")}
            />
            {STATEMENT_FIELDS.map((field) => (
              <SelectField
                key={field}
                label={STATEMENT_FIELD_LABELS[field]}
                value={columnName(mapping.columns[field])}
                onPress={() => setPicking(field)}
              />
            ))}
            {mapProblem ? <Notice tone="warn" text={mapProblem} /> : null}
            {read && !mapProblem ? (
              <>
                <KeyValue
                  label="Lines found"
                  value={`${read.lines.length}${read.lines.length ? ` (${formatDate(read.lines[0]?.date ?? "")} to ${formatDate(read.lines[read.lines.length - 1]?.date ?? "")})` : ""}`}
                />
                <KeyValue label="Money in" value={formatINR(moneyIn)} />
                <KeyValue label="Money out" value={formatINR(moneyOut)} />
                {read.problems.slice(0, 5).map((p) => (
                  <Notice
                    key={p.row}
                    tone="warn"
                    text={`Row ${p.row}: ${p.message}`}
                  />
                ))}
                <Button
                  write
                  label={upload.isPending ? "Uploading..." : "Upload lines"}
                  icon="check"
                  variant="primary"
                  disabled={upload.isPending || !read.lines.length}
                  onPress={() =>
                    void guard(async () => {
                      const result = await upload.mutateAsync({
                        ledgerId,
                        fileName: file.name.slice(0, 120),
                        lines: read.lines,
                      });
                      setFile(null);
                      setMapping(null);
                      router.push(
                        `/bank-statements/${result.statement.id}${result.alreadyUploaded ? "?again=1" : result.duplicates ? `?duplicates=${result.duplicates}` : ""}`,
                      );
                    })
                  }
                />
              </>
            ) : null}
          </View>
        </Card>
      ) : null}
      {problem ? <Notice tone="warn" text={problem} /> : null}
      <PickerSheet
        visible={picking !== null}
        title={
          picking === "header"
            ? "Which row has the column names?"
            : picking
              ? `${STATEMENT_FIELD_LABELS[picking]} column`
              : ""
        }
        options={
          picking === "header"
            ? (file?.rows ?? []).slice(0, 40).map((row, i) => ({
                id: String(i),
                title: `Row ${i + 1}`,
                subtitle: row.filter(Boolean).slice(0, 4).join(" · "),
              }))
            : [
                { id: "-1", title: "Not in this file" },
                ...header.map((h, i) => ({
                  id: String(i),
                  title: h || `Column ${i + 1}`,
                  subtitle:
                    file?.rows[mapping ? mapping.headerRow + 1 : 1]?.[i],
                })),
              ]
        }
        onSelect={(id) => {
          const n = Number(id);
          if (mapping && picking === "header")
            setMapping({
              headerRow: n,
              columns: guessStatementMapping([file?.rows[n] ?? []]).columns,
            });
          else if (mapping && picking && picking !== "header") {
            const columns = { ...mapping.columns };
            if (n < 0) delete columns[picking];
            else columns[picking] = n;
            setMapping({ ...mapping, columns });
          }
          setPicking(null);
        }}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

function Statements({ ledgerId }: { ledgerId: string }) {
  const list = useServiceQuery({
    queryKey: ["bank-statements", ledgerId],
    queryFn: (services) => services.bankStatementService.list(ledgerId),
  });
  return (
    <QueryView query={list}>
      {(rows) =>
        rows.length ? (
          <View style={{ gap: space.sm }}>
            <Txt variant="heading">Statements</Txt>
            <Card>
              {rows.map((s, i) => (
                <ListRow
                  key={s.id}
                  title={s.fileName}
                  subtitle={`${formatDate(s.fromDate)} to ${formatDate(s.toDate)} · ${s.addedCount} lines`}
                  right={
                    <Badge
                      label={
                        s.openCount ? `${s.openCount} to match` : "All done"
                      }
                      tone={s.openCount ? "warn" : "ok"}
                    />
                  }
                  chevron
                  last={i === rows.length - 1}
                  onPress={() => router.push(`/bank-statements/${s.id}`)}
                />
              ))}
            </Card>
          </View>
        ) : null
      }
    </QueryView>
  );
}
