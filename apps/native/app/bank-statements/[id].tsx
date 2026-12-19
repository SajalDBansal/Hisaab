import { useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type {
  BankStatementLine,
  BankStatementView,
  MatchCandidate,
  StatementLineAction,
} from "@repo/contracts";
import {
  formatDate,
  formatINR,
  guessParty,
  type VoucherType,
} from "@repo/core";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Header,
  KeyValue,
  Notice,
  PickerSheet,
  QueryView,
  Screen,
  Segmented,
  Txt,
  showError,
  showToast,
} from "@/components";
import { voucherTypeLabel } from "@/data/labels";
import { useParties, useRefreshAll } from "@/data/queries";
import { useServiceMutation, useServiceQuery } from "@/data/scopedHooks";
import { bankLineHref } from "@/forms/bankLine";
import { colors, space } from "@/theme";

type Filter = "check" | "open" | "matched" | "ignored" | "all";

const lineFilter: Record<Filter, (l: BankStatementLine) => boolean> = {
  check: (l) => l.status === "open" && l.suggested,
  open: (l) => l.status === "open" && !l.suggested,
  matched: (l) => l.status === "matched",
  ignored: (l) => l.status === "ignored",
  all: () => true,
};

/**
 * One bank statement (doc 37, T45): each line is suggested an entry from
 * the books (same amount and direction, date within a few days, cheque or
 * reference number first), confirmed by hand, matched to another entry,
 * turned into a new receipt, payment or expense, or ignored.
 */
export default function BankStatementScreen() {
  const { id, again, duplicates } = useLocalSearchParams<{
    id: string;
    again?: string;
    duplicates?: string;
  }>();
  const view = useServiceQuery({
    queryKey: ["bank-statements", "view", id],
    queryFn: (services) => services.bankStatementService.view(id),
  });
  return (
    <Screen
      header={
        <Header title="Bank statement" subtitle="Match lines with the books" />
      }
    >
      {again ? (
        <Notice
          tone="info"
          text="This file was uploaded before; nothing new was added."
        />
      ) : duplicates ? (
        <Notice
          tone="info"
          text={`${duplicates} lines were already in an earlier statement and were skipped.`}
        />
      ) : null}
      <QueryView query={view}>{(data) => <Statement data={data} />}</QueryView>
    </Screen>
  );
}

function Statement({ data }: { data: BankStatementView }) {
  const refresh = useRefreshAll();
  const parties = useParties();
  const counts = {
    check: data.lines.filter(lineFilter.check).length,
    open: data.lines.filter(lineFilter.open).length,
    matched: data.lines.filter(lineFilter.matched).length,
    ignored: data.lines.filter(lineFilter.ignored).length,
  };
  const [filter, setFilter] = useState<Filter>(
    counts.check ? "check" : counts.open ? "open" : "all",
  );
  const [picking, setPicking] = useState<BankStatementLine | null>(null);
  const act = useServiceMutation({
    mutationFn: (
      services,
      input: { line: BankStatementLine; action: StatementLineAction },
    ) =>
      services.bankStatementService.act(
        data.statement.id,
        input.line.id,
        input.line.version,
        input.action,
      ),
    onSuccess: refresh,
  });
  const confirm = useServiceMutation({
    mutationFn: (services) =>
      services.bankStatementService.confirm(data.statement.id, {
        lines: data.lines
          .filter((l) => l.status === "open" && l.suggested && l.match)
          .map((l) => ({
            id: l.id,
            version: l.version,
            voucherId: l.match?.voucherId ?? "",
          })),
      }),
    onSuccess: refresh,
  });
  const run = (line: BankStatementLine, action: StatementLineAction) =>
    act
      .mutateAsync({ line, action })
      .catch((e) => showError("Couldn't update the line", e));
  const shown = data.lines.filter(lineFilter[filter]);
  const s = data.statement;
  const partyRows = (parties.data ?? []).map((p) => p.party);
  const createEntry = (
    line: BankStatementLine,
    path: "/receipt/new" | "/payment/new" | "/expense/new",
  ) =>
    router.push(
      bankLineHref(path, {
        statementId: s.id,
        lineId: line.id,
        version: line.version,
        date: line.date,
        amount: line.credit || line.debit,
        ledgerId: s.ledgerId,
        reference: line.reference,
        narration: line.narration,
        partyId:
          path === "/expense/new"
            ? undefined
            : guessParty(line.narration, partyRows)?.id,
      }) as never,
    );
  const options = (line: BankStatementLine) => {
    const amount = line.credit - line.debit;
    return data.open
      .filter((c) => c.amount === amount)
      .sort(
        (a, b) =>
          Math.abs(Date.parse(a.date) - Date.parse(line.date)) -
          Math.abs(Date.parse(b.date) - Date.parse(line.date)),
      );
  };
  return (
    <View style={{ gap: space.md }}>
      <Card>
        <View style={{ gap: space.xs }}>
          <KeyValue label="File" value={s.fileName} />
          <KeyValue
            label="Period"
            value={`${formatDate(s.fromDate)} to ${formatDate(s.toDate)}`}
          />
          <KeyValue
            label="Lines"
            value={`${s.addedCount} · ${counts.matched} matched · ${counts.check} suggested · ${counts.open} unmatched`}
          />
        </View>
      </Card>
      {counts.check ? (
        <Button
          label={
            confirm.isPending
              ? "Confirming..."
              : `Confirm all ${counts.check} suggested matches`
          }
          icon="check-circle"
          variant="primary"
          disabled={confirm.isPending}
          onPress={() =>
            void confirm.mutateAsync(undefined).then(
              (r) =>
                showToast(
                  `${r.confirmed} matched${r.problems.length ? `; ${r.problems.length} not: ${r.problems[0]}` : ""}`,
                ),
              (e) => showError("Couldn't confirm", e),
            )
          }
        />
      ) : null}
      <Segmented
        options={[
          { value: "check", label: `Suggested ${counts.check}` },
          { value: "open", label: `Unmatched ${counts.open}` },
          { value: "matched", label: `Matched ${counts.matched}` },
          { value: "all", label: "All" },
        ]}
        value={filter === "ignored" ? "all" : filter}
        onChange={setFilter}
      />
      {shown.length === 0 ? (
        <EmptyState
          icon="check-circle"
          title="Nothing here"
          message={
            filter === "check"
              ? "No suggestions left. Look at unmatched lines."
              : "No lines in this list."
          }
        />
      ) : null}
      {shown.map((line) => (
        <Card key={line.id}>
          <View style={{ gap: space.sm }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space.sm,
              }}
            >
              <Txt variant="label" style={{ flex: 1 }}>
                {formatDate(line.date)}
              </Txt>
              <Txt
                variant="label"
                num
                style={{ color: line.credit ? colors.get : colors.give }}
              >
                {line.credit
                  ? `+ ${formatINR(line.credit)}`
                  : `- ${formatINR(line.debit)}`}
              </Txt>
            </View>
            <Txt variant="small" tone="body" style={{ flexShrink: 1 }}>
              {[line.narration, line.reference && `Ref ${line.reference}`]
                .filter(Boolean)
                .join(" · ") || "No narration"}
            </Txt>
            {line.match ? (
              <MatchRow
                match={line.match}
                status={line.status === "matched" ? "Matched" : "Suggested"}
              />
            ) : null}
            <View
              style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}
            >
              {line.status === "open" && line.suggested && line.match ? (
                <Button
                  write
                  label="Confirm"
                  icon="check"
                  size="sm"
                  variant="primary"
                  disabled={act.isPending}
                  onPress={() =>
                    void run(line, {
                      action: "match",
                      voucherId: line.match?.voucherId ?? "",
                    })
                  }
                />
              ) : null}
              {line.status === "open" ? (
                <>
                  <Button
                    write
                    label={line.suggested ? "Other entry" : "Match"}
                    icon="link"
                    size="sm"
                    onPress={() => setPicking(line)}
                  />
                  {line.credit ? (
                    <Button
                      label="New receipt"
                      icon="arrow-down-left"
                      size="sm"
                      onPress={() => createEntry(line, "/receipt/new")}
                    />
                  ) : (
                    <>
                      <Button
                        label="New payment"
                        icon="arrow-up-right"
                        size="sm"
                        onPress={() => createEntry(line, "/payment/new")}
                      />
                      <Button
                        label="New expense"
                        icon="credit-card"
                        size="sm"
                        onPress={() => createEntry(line, "/expense/new")}
                      />
                    </>
                  )}
                  <Button
                    label="Ignore"
                    icon="eye-off"
                    size="sm"
                    onPress={() => void run(line, { action: "ignore" })}
                  />
                </>
              ) : line.status === "matched" ? (
                <Button
                  write
                  label="Unmatch"
                  icon="x"
                  size="sm"
                  onPress={() => void run(line, { action: "unmatch" })}
                />
              ) : (
                <>
                  <Badge label="Ignored" tone="neutral" />
                  <Button
                    label="Bring back"
                    icon="rotate-ccw"
                    size="sm"
                    onPress={() => void run(line, { action: "reopen" })}
                  />
                </>
              )}
            </View>
          </View>
        </Card>
      ))}
      <PickerSheet
        visible={!!picking}
        title="Entries with the same amount"
        options={
          picking
            ? options(picking).map((c) => ({
                id: c.voucherId,
                title: `${c.number} · ${c.label}`,
                subtitle: `${voucherTypeLabel[c.type as VoucherType] ?? c.type} · ${formatDate(c.date)}${c.reference ? ` · Ref ${c.reference}` : ""}`,
              }))
            : []
        }
        onSelect={(voucherId) => {
          const line = picking;
          setPicking(null);
          if (line) void run(line, { action: "match", voucherId });
        }}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

function MatchRow({
  match,
  status,
}: {
  match: MatchCandidate;
  status: "Matched" | "Suggested";
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.sm,
        padding: space.sm,
        backgroundColor: colors.surfaceSoft,
        borderRadius: 8,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="small" numberOfLines={1}>
          {`${match.number} · ${match.label}`}
        </Txt>
        <Txt variant="small" tone="body" numberOfLines={1}>
          {`${voucherTypeLabel[match.type as VoucherType] ?? match.type} · ${formatDate(match.date)}${match.reference ? ` · Ref ${match.reference}` : ""}`}
        </Txt>
      </View>
      <Badge label={status} tone={status === "Matched" ? "ok" : "warn"} />
    </View>
  );
}
