import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import {
  DEFAULT_CHEQUE_LAYOUT,
  chequeHtml,
  chequeLayoutProblems,
  today,
  type ChequeLayout,
  type Ledger,
} from "@repo/core";
import {
  Button,
  Card,
  Checkbox,
  Header,
  HtmlPreview,
  Notice,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
} from "@/components";
import { printHtml } from "@/data/print";
import { useFirm, useLedgers, useSaveChequeLayout } from "@/data/queries";
import { space } from "@/theme";

type Path = [keyof ChequeLayout, string?];
const FIELDS: { title: string; paths: [string, Path][] }[] = [
  {
    title: "Cheque leaf",
    paths: [
      ["Width (mm)", ["width"]],
      ["Height (mm)", ["height"]],
      ["Type size (pt)", ["fontSize"]],
    ],
  },
  {
    title: "Date boxes",
    paths: [
      ["From left", ["date", "x"]],
      ["From top", ["date", "y"]],
      ["Box spacing", ["date", "gap"]],
    ],
  },
  {
    title: "Payee",
    paths: [
      ["From left", ["payee", "x"]],
      ["From top", ["payee", "y"]],
      ["Width", ["payee", "width"]],
    ],
  },
  {
    title: "Amount in words",
    paths: [
      ["From left", ["words", "x"]],
      ["From top", ["words", "y"]],
      ["Width", ["words", "width"]],
    ],
  },
  {
    title: "Amount in words, second line",
    paths: [
      ["From left", ["words2", "x"]],
      ["From top", ["words2", "y"]],
      ["Width", ["words2", "width"]],
    ],
  },
  {
    title: "Amount in figures",
    paths: [
      ["From left", ["figures", "x"]],
      ["From top", ["figures", "y"]],
    ],
  },
  {
    title: "A/c payee lines",
    paths: [
      ["From left", ["acPayee", "x"]],
      ["From top", ["acPayee", "y"]],
    ],
  },
  {
    title: "For firm (above the signature)",
    paths: [
      ["From left", ["signature", "x"]],
      ["From top", ["signature", "y"]],
    ],
  },
];

const read = (layout: ChequeLayout, [a, b]: Path) => {
  const value = layout[a];
  return String(
    b ? (value as unknown as Record<string, number>)[b] : (value as number),
  );
};

/** Where each field prints on this bank's cheque leaf, in mm (doc 37, T46). */
export default function ChequeLayoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ledgers = useLedgers();
  return (
    <Screen
      header={
        <Header title="Cheque layout" subtitle="Positions in millimetres" />
      }
    >
      <QueryView query={ledgers}>
        {(rows) => {
          const ledger = rows.find((r) => r.ledger.id === id)?.ledger;
          return ledger ? (
            <Editor key={ledger.id} ledger={ledger} />
          ) : (
            <Notice text="This bank account was not found." />
          );
        }}
      </QueryView>
    </Screen>
  );
}

function Editor({ ledger }: { ledger: Ledger }) {
  const firm = useFirm();
  const save = useSaveChequeLayout();
  const start = ledger.chequeLayout ?? DEFAULT_CHEQUE_LAYOUT;
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      FIELDS.flatMap((g) => g.paths).map(([, p]) => [
        p.filter(Boolean).join("."),
        read(start, p),
      ]),
    ),
  );
  const [acPayee, setAcPayee] = useState(start.acPayee.show);
  const [signature, setSignature] = useState(start.signature.show);
  const layout = useMemo(() => {
    const next = JSON.parse(JSON.stringify(start)) as ChequeLayout;
    for (const [, [a, b]] of FIELDS.flatMap((g) => g.paths)) {
      const n = Number(text[[a, b].filter(Boolean).join(".")]);
      if (b) (next[a] as unknown as Record<string, number>)[b] = n;
      else (next as unknown as Record<string, number>)[a] = n;
    }
    next.acPayee.show = acPayee;
    next.signature.show = signature;
    return next;
  }, [text, acPayee, signature, start]);
  const problems = chequeLayoutProblems(layout);
  const sample = useMemo(
    () =>
      problems.length
        ? ""
        : chequeHtml({
            layout,
            payee: "Sample Payee Name",
            amount: 1234550,
            date: today(),
            firmName: firm.data?.name ?? "Your firm",
            test: true,
          }),
    [layout, problems.length, firm.data?.name],
  );
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (e) {
      showError("Couldn't save", e);
    }
  };
  return (
    <View style={{ gap: space.lg }}>
      <Txt variant="small" tone="body">
        {ledger.name}: measure from the top-left corner of the cheque leaf.
        Print a test on plain paper, hold it against a cheque and move the
        fields until they sit on the lines.
      </Txt>
      {sample ? (
        <HtmlPreview html={sample} height={200} pageWidth={800} />
      ) : null}
      {problems.length ? <Notice text={problems.join(" ")} /> : null}
      {FIELDS.map((group) => (
        <Card key={group.title}>
          <View style={{ gap: space.sm }}>
            <Txt variant="heading">{group.title}</Txt>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {group.paths.map(([label, p]) => {
                const key = p.filter(Boolean).join(".");
                return (
                  <View key={key} style={{ flex: 1 }}>
                    <TextField
                      label={label}
                      value={text[key] ?? ""}
                      keyboardType="decimal-pad"
                      onChangeText={(v) => setText((t) => ({ ...t, [key]: v }))}
                    />
                  </View>
                );
              })}
            </View>
          </View>
        </Card>
      ))}
      <Checkbox
        label='Print "A/c Payee Only" lines'
        checked={acPayee}
        onChange={setAcPayee}
      />
      <Checkbox
        label='Print "For firm" above the signature'
        checked={signature}
        onChange={setSignature}
      />
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Button
          label="Test print"
          icon="printer"
          disabled={!sample}
          onPress={() => run(() => printHtml(sample))}
        />
        <Button
          label="Standard leaf"
          icon="rotate-ccw"
          onPress={() => {
            setText(
              Object.fromEntries(
                FIELDS.flatMap((g) => g.paths).map(([, p]) => [
                  p.filter(Boolean).join("."),
                  read(DEFAULT_CHEQUE_LAYOUT, p),
                ]),
              ),
            );
            setAcPayee(DEFAULT_CHEQUE_LAYOUT.acPayee.show);
            setSignature(DEFAULT_CHEQUE_LAYOUT.signature.show);
          }}
        />
        <Button
          write
          label="Save"
          icon="check"
          variant="primary"
          style={{ flex: 1 }}
          disabled={problems.length > 0}
          loading={save.isPending}
          onPress={() =>
            run(() =>
              save.mutateAsync({
                id: ledger.id,
                layout,
                version: ledger.version,
              }),
            )
          }
        />
      </View>
    </View>
  );
}
