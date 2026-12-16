import { router, useLocalSearchParams, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import {
  addDays,
  financialYear,
  periodRange,
  statementHtml,
  today,
  type Firm,
  type Party,
} from "@repo/core";
import {
  Button,
  Chip,
  ChipRow,
  FooterBar,
  Header,
  HtmlPreview,
  Notice,
  QueryView,
  Screen,
  Txt,
  showError,
} from "@/components";
import { printHtml, sharePdf } from "@/data/print";
import { useExportReport, useFirm, useParty } from "@/data/queries";
import { space } from "@/theme";

/**
 * Statement of account for a customer or supplier (doc 37, T46): the party's
 * ledger for a period, from the same general ledger as Reports, as a letter
 * to print or share.
 */
export default function PartyStatementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const firm = useFirm();
  const party = useParty(id);
  return (
    <Screen
      header={<Header title="Statement of account" subtitle="Print or share" />}
    >
      <QueryView query={firm}>
        {(f) => (
          <QueryView query={party}>
            {(p) => <Statement firm={f} party={p.party} />}
          </QueryView>
        )}
      </QueryView>
    </Screen>
  );
}

function periods(firm: Firm) {
  const now = today();
  const fy = financialYear(now);
  const previous = financialYear(addDays(fy.start, -1));
  return [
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
    .filter((p) => p.to >= firm.fyStart && p.from <= p.to)
    .map((p) => ({
      ...p,
      from: p.from < firm.fyStart ? firm.fyStart : p.from,
    }));
}

function Statement({ firm, party }: { firm: Firm; party: Party }) {
  const options = useMemo(() => periods(firm), [firm]);
  const [period, setPeriod] = useState(
    options.find((o) => o.id === "fy")?.id ?? options[0]?.id,
  );
  const chosen = options.find((o) => o.id === period) ?? options[0];
  const exporter = useExportReport();
  const [html, setHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const { mutateAsync } = exporter;
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    setHtml("");
    mutateAsync({
      report: "general-ledger",
      tax: "all",
      from: chosen.from,
      to: chosen.to,
      accountKey: `party:${party.id}`,
      includeNarration: false,
      includeZeroBalances: true,
    })
      .then((doc) => {
        if (live)
          setHtml(
            statementHtml({
              doc,
              firm,
              party,
              from: chosen.from,
              to: chosen.to,
            }),
          );
      })
      .catch((e) => live && showError("Couldn't make the statement", e));
    return () => {
      live = false;
    };
  }, [chosen, firm, party, mutateAsync]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      showError("Couldn't share", e);
    } finally {
      setBusy(false);
    }
  };
  if (!chosen) return <Notice text="These books have no period to show." />;
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="heading">{party.name}</Txt>
      <ChipRow>
        {options.map((o) => (
          <Chip
            key={o.id}
            label={o.title}
            selected={o.id === period}
            onPress={() => setPeriod(o.id)}
          />
        ))}
      </ChipRow>
      {html ? (
        <HtmlPreview html={html} height={620} pageWidth={800} />
      ) : (
        <Txt tone="body">Preparing the statement…</Txt>
      )}
      <FooterBar>
        <Button
          label="Print"
          icon="printer"
          disabled={!html}
          onPress={() => run(() => printHtml(html))}
        />
        <Button
          label="Email"
          icon="mail"
          disabled={!html}
          onPress={() =>
            router.push(
              `/email/send?kind=statement&id=${party.id}&from=${chosen.from}&to=${chosen.to}` as Href,
            )
          }
        />
        <Button
          label="Share PDF"
          icon="share-2"
          variant="primary"
          disabled={!html}
          loading={busy}
          style={{ flex: 1 }}
          onPress={() =>
            run(() =>
              sharePdf(
                html,
                `Statement_${party.name.replace(/[^A-Za-z0-9]+/g, "_")}_${chosen.from}_${chosen.to}`,
                `Statement of account - ${party.name}`,
              ),
            )
          }
        />
      </FooterBar>
    </View>
  );
}
