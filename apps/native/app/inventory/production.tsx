import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { bomComponentsFor, today, tracksStock } from "@repo/core";
import {
  Button,
  DateField,
  EmptyState,
  Header,
  PickerSheet,
  Screen,
  SelectField,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useBoms, useProduce } from "@/data/manufacturingHooks";
import { useFeature, useItems } from "@/data/queries";
import { GodownField } from "@/forms/GodownField";
import { StockRows, filledRows, type StockRow } from "@/forms/StockRows";
import { space } from "@/theme";

/**
 * A production entry (doc 37, T40): components leave the godown oldest first
 * at cost and the finished goods arrive at that cost. Nothing is posted.
 */
export default function ProductionScreen() {
  const on = useFeature("manufacturing");
  const items = useItems();
  const boms = useBoms();
  const produce = useProduce();
  const [date, setDate] = useState(today());
  const [godownId, setGodownId] = useState<string>();
  const [itemId, setItemId] = useState<string>();
  const [qty, setQty] = useState("");
  const [rows, setRows] = useState<StockRow[]>([{ qty: "" }]);
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState(false);
  const bom = boms.data?.find((b) => b.itemId === itemId && b.active);
  // The BOM fills the components for the quantity made; they can be changed.
  const fill = (id?: string, made = qty) => {
    const b = boms.data?.find((x) => x.itemId === id && x.active);
    if (b && Number(made) > 0)
      setRows(
        bomComponentsFor(b, Number(made)).map((c) => ({
          itemId: c.itemId,
          qty: String(c.qty),
        })),
      );
  };
  const item = items.data?.find((r) => r.item.id === itemId)?.item;
  const save = async () => {
    if (!itemId) return showError("Couldn't save", "Pick the item made.");
    const components = filledRows(rows);
    if (!components.length)
      return showError("Couldn't save", "List the components used.");
    try {
      const saved = await produce.mutateAsync({
        date,
        itemId,
        qty: Number(qty),
        godownId,
        components,
        ...(bom ? { bomId: bom.id } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      router.replace(`/voucher/${saved.id}`);
    } catch (error) {
      showError("Couldn't save", error);
    }
  };
  return (
    <Screen
      header={
        <Header
          close
          title="Record production"
          subtitle="Components into finished goods"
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
          <DateField value={date} onChange={setDate} />
          <GodownField
            value={godownId}
            onChange={setGodownId}
            note="Components come from here; the goods made go here."
          />
          <SelectField
            label="Item made"
            value={item?.name}
            placeholder="Pick the finished item"
            onPress={() => setPicking(true)}
          />
          <TextField
            label={`Quantity made${item ? ` (${item.unit})` : ""}`}
            value={qty}
            keyboardType="decimal-pad"
            onChangeText={(q) => {
              setQty(q);
              fill(itemId, q);
            }}
          />
          <Txt variant="bodyStrong">Components used</Txt>
          {itemId && !bom ? (
            <Txt variant="caption" tone="body">
              No bill of materials for this item: list what was used.
            </Txt>
          ) : null}
          <StockRows
            rows={rows}
            onChange={setRows}
            label="Component"
            exclude={itemId}
          />
          <TextField
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={300}
          />
          <Txt variant="caption" tone="body">
            Components are taken oldest stock first, at cost; the goods made are
            valued at what they used. Labour and overheads stay as expenses.
            Nothing is posted to the accounts.
          </Txt>
          <Button
            write
            label="Save production"
            icon="check"
            variant="primary"
            loading={produce.isPending}
            onPress={() => void save()}
          />
        </View>
      )}
      <PickerSheet
        visible={picking}
        title="Item made"
        onClose={() => setPicking(false)}
        onSelect={(x) => {
          setItemId(x);
          fill(x);
          setPicking(false);
        }}
        options={(items.data ?? [])
          .filter((r) => tracksStock(r.item) && !r.item.trackSerials)
          .map((r) => ({
            id: r.item.id,
            title: r.item.name,
            subtitle: boms.data?.some((b) => b.itemId === r.item.id && b.active)
              ? "Has a BOM"
              : undefined,
          }))}
      />
    </Screen>
  );
}
