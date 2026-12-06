import { useState } from "react";
import { View } from "react-native";
import {
  LABEL_LAYOUTS,
  labelSheetHtml,
  type Label,
  type LabelLayout,
} from "@repo/core";
import {
  Button,
  Checkbox,
  EmptyState,
  Header,
  HtmlPreview,
  ListRow,
  Screen,
  Segmented,
  TextField,
  Txt,
  showError,
} from "@/components";
import { printHtml } from "@/data/print";
import { useFeature, useItems } from "@/data/queries";
import { space } from "@/theme";

/** Barcode label sheets (doc 37, T34): pick items and copies, print on A4 label paper. */
export default function LabelsScreen() {
  const on = useFeature("barcodes");
  const items = useItems();
  const [copies, setCopies] = useState<Record<string, string>>({});
  const [layout, setLayout] = useState<LabelLayout>("3x10");
  const [price, setPrice] = useState(true);
  const coded = (items.data ?? []).filter((r) => r.item.barcode);
  const labels: Label[] = coded.flatMap((r) =>
    Array.from(
      {
        length: Math.min(
          500,
          Math.max(0, Math.floor(Number(copies[r.item.id] || 0))),
        ),
      },
      () => ({
        name: r.item.name,
        barcode: r.item.barcode!,
        ...(price ? { price: r.item.salePrice } : {}),
      }),
    ),
  );
  const html = labels.length ? labelSheetHtml(labels, layout) : "";
  return (
    <Screen
      header={
        <Header
          close
          title="Barcode labels"
          subtitle="Print a sheet of labels"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Barcodes are switched off"
          message="Turn them on in Settings → Features."
        />
      ) : !coded.length ? (
        <EmptyState
          title="No item has a barcode yet"
          message="Open an item and type, scan or generate its barcode."
        />
      ) : (
        <View style={{ gap: space.md }}>
          <Segmented<LabelLayout>
            value={layout}
            onChange={setLayout}
            options={(Object.keys(LABEL_LAYOUTS) as LabelLayout[]).map((k) => ({
              value: k,
              label: k.replace("x", " × "),
            }))}
          />
          <Txt variant="caption" tone="body">
            {LABEL_LAYOUTS[layout].title} on A4.
          </Txt>
          <Checkbox
            label="Print the sale price"
            checked={price}
            onChange={setPrice}
          />
          <Button
            label="One label of each"
            size="sm"
            onPress={() =>
              setCopies(Object.fromEntries(coded.map((r) => [r.item.id, "1"])))
            }
          />
          <View>
            {coded.map((r, i) => (
              <ListRow
                key={r.item.id}
                title={r.item.name}
                subtitle={r.item.barcode}
                right={
                  <View style={{ width: 72 }}>
                    <TextField
                      label="Copies"
                      value={copies[r.item.id] ?? ""}
                      keyboardType="number-pad"
                      onChangeText={(t) =>
                        setCopies((c) => ({ ...c, [r.item.id]: t }))
                      }
                    />
                  </View>
                }
                last={i === coded.length - 1}
              />
            ))}
          </View>
          {html ? (
            <>
              <Txt variant="bodyStrong">
                {labels.length} label{labels.length === 1 ? "" : "s"}
              </Txt>
              <HtmlPreview html={html} height={420} pageWidth={794} />
              <Button
                label="Print labels"
                icon="printer"
                variant="primary"
                onPress={() =>
                  void Promise.resolve(printHtml(html)).catch((e) =>
                    showError("Couldn't print", e),
                  )
                }
              />
            </>
          ) : (
            <Txt tone="body">Enter how many labels to print for each item.</Txt>
          )}
        </View>
      )}
    </Screen>
  );
}
