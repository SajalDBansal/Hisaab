import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { canSeeCosts, formatINR, tracksStock } from "@repo/core";
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  Header,
  KeyValue,
  PickerSheet,
  QueryView,
  Screen,
  SelectField,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useBomCost, useBoms, useSaveBom } from "@/data/manufacturingHooks";
import { useFeature, useItems } from "@/data/queries";
import { StockRows, type StockRow } from "@/forms/StockRows";
import { space } from "@/theme";

/** A bill of materials (doc 37, T40) and what it costs today. */
export default function BomScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const on = useFeature("manufacturing");
  const { role } = useData();
  const boms = useBoms();
  const items = useItems();
  const save = useSaveBom();
  const cost = useBomCost(id);
  const bom = boms.data?.find((b) => b.id === id);
  const [itemId, setItemId] = useState<string>();
  const [outputQty, setOutputQty] = useState("1");
  const [rows, setRows] = useState<StockRow[]>([{ qty: "" }]);
  const [note, setNote] = useState("");
  const [active, setActive] = useState(true);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!bom) return;
    setItemId(bom.itemId);
    setOutputQty(String(bom.outputQty));
    setRows(
      bom.components.map((c) => ({
        itemId: c.itemId,
        qty: String(c.qty),
        wastage: c.wastagePct ? String(c.wastagePct) : "",
      })),
    );
    setNote(bom.note ?? "");
    setActive(bom.active);
  }, [bom]);
  const itemName = (x?: string) =>
    items.data?.find((r) => r.item.id === x)?.item.name;
  const submit = async () => {
    if (!itemId) return showError("Couldn't save", "Pick the finished item.");
    try {
      await save.mutateAsync({
        id,
        version: bom?.version,
        input: {
          itemId,
          outputQty: Number(outputQty),
          components: rows
            .filter((r) => r.itemId && Number(r.qty) > 0)
            .map((r) => ({
              itemId: r.itemId!,
              qty: Number(r.qty),
              ...(Number(r.wastage) ? { wastagePct: Number(r.wastage) } : {}),
            })),
          ...(note.trim() ? { note: note.trim() } : {}),
          active,
        },
      });
      if (router.canGoBack()) router.back();
      else router.replace("/inventory/manufacturing");
    } catch (error) {
      showError("Couldn't save", error);
    }
  };
  return (
    <Screen
      header={
        <Header
          close
          title={id ? "Bill of materials" : "New bill of materials"}
          subtitle="What one batch of a finished item uses"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Manufacturing is switched off"
          message="Turn it on in Settings → Features."
        />
      ) : (
        <View style={{ gap: space.md }}>
          <SelectField
            label="Finished item"
            value={itemName(itemId)}
            placeholder="Pick the item made"
            onPress={() => setPicking(true)}
          />
          <TextField
            label="Batch makes (quantity)"
            value={outputQty}
            keyboardType="decimal-pad"
            onChangeText={setOutputQty}
          />
          <Txt variant="bodyStrong">Components for one batch</Txt>
          <StockRows
            rows={rows}
            onChange={setRows}
            label="Component"
            wastage
            exclude={itemId}
          />
          <TextField
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={300}
          />
          <Checkbox
            label="In use"
            checked={active}
            onChange={setActive}
            note="Production uses the item's BOM while it is in use."
          />
          <Button
            write
            label="Save BOM"
            icon="check"
            variant="primary"
            loading={save.isPending}
            onPress={() => void submit()}
          />
          {id && canSeeCosts(role) ? (
            <QueryView query={cost}>
              {(sheet) => (
                <Card style={{ gap: 0 }}>
                  <Txt variant="bodyStrong">Cost sheet (today)</Txt>
                  {sheet.lines.map((l) => (
                    <KeyValue
                      key={l.itemId}
                      label={`${l.itemName} · ${l.qty} ${l.unit}${l.wastagePct ? ` (incl. ${l.wastagePct}% waste)` : ""}${l.short ? " · short" : ""}`}
                      value={formatINR(l.stockCost)}
                    />
                  ))}
                  <KeyValue
                    label={`Batch of ${sheet.outputQty} ${sheet.unit}`}
                    value={formatINR(sheet.stockCost)}
                  />
                  <KeyValue
                    label={`Per ${sheet.unit}`}
                    value={formatINR(sheet.unitCost)}
                  />
                  <Txt variant="caption" tone="body">
                    At the FIFO cost of stock in hand; anything beyond it at the
                    latest cost.
                  </Txt>
                </Card>
              )}
            </QueryView>
          ) : null}
        </View>
      )}
      <PickerSheet
        visible={picking}
        title="Finished item"
        onClose={() => setPicking(false)}
        onSelect={(x) => {
          setItemId(x);
          setPicking(false);
        }}
        options={(items.data ?? [])
          .filter((r) => tracksStock(r.item))
          .map((r) => ({ id: r.item.id, title: r.item.name }))}
      />
    </Screen>
  );
}
