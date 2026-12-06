import { useState } from "react";
import { View } from "react-native";
import { tracksStock } from "@repo/core";
import {
  Button,
  IconButton,
  PickerSheet,
  SelectField,
  TextField,
} from "@/components";
import { useItems } from "@/data/queries";
import { space } from "@/theme";

export type StockRow = { itemId?: string; qty: string; wastage?: string };

/**
 * Item + quantity rows for stock entries (doc 37, T40/T41): components of a
 * BOM or production, material sent to or received from a job worker.
 * `wastage` adds a wastage % column; `exclude` hides an item from the picker.
 */
export function StockRows({
  rows,
  onChange,
  label = "Item",
  wastage,
  exclude,
}: {
  rows: StockRow[];
  onChange: (rows: StockRow[]) => void;
  label?: string;
  wastage?: boolean;
  exclude?: string;
}) {
  const items = useItems();
  const [picking, setPicking] = useState<number | null>(null);
  const item = (id?: string) => items.data?.find((r) => r.item.id === id)?.item;
  const set = (index: number, patch: Partial<StockRow>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <View style={{ gap: space.sm }}>
      {rows.map((row, index) => (
        <View
          key={index}
          style={{
            flexDirection: "row",
            gap: space.sm,
            alignItems: "flex-end",
          }}
        >
          <View style={{ flex: 2 }}>
            <SelectField
              label={`${label} ${index + 1}`}
              value={item(row.itemId)?.name}
              placeholder="Pick an item"
              onPress={() => setPicking(index)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label={`Qty${item(row.itemId) ? ` (${item(row.itemId)!.unit})` : ""}`}
              value={row.qty}
              keyboardType="decimal-pad"
              onChangeText={(qty) => set(index, { qty })}
            />
          </View>
          {wastage ? (
            <View style={{ flex: 1 }}>
              <TextField
                label="Waste %"
                value={row.wastage ?? ""}
                keyboardType="decimal-pad"
                onChangeText={(w) => set(index, { wastage: w })}
              />
            </View>
          ) : null}
          {rows.length > 1 ? (
            <IconButton
              icon="trash-2"
              label="Remove item"
              onPress={() => onChange(rows.filter((_, i) => i !== index))}
            />
          ) : null}
        </View>
      ))}
      <Button
        label="Add another item"
        icon="plus"
        size="sm"
        onPress={() => onChange([...rows, { qty: "" }])}
      />
      <PickerSheet
        visible={picking !== null}
        title={label}
        onClose={() => setPicking(null)}
        onSelect={(id) => {
          if (picking !== null) set(picking, { itemId: id });
          setPicking(null);
        }}
        options={(items.data ?? [])
          .filter((r) => tracksStock(r.item) && r.item.id !== exclude)
          .map((r) => ({
            id: r.item.id,
            title: r.item.name,
            subtitle: `${r.qty} ${r.item.unit} in stock`,
          }))}
      />
    </View>
  );
}

/** Filled rows as {itemId, qty}. */
export const filledRows = (rows: StockRow[]) =>
  rows
    .filter((r) => r.itemId && Number(r.qty) > 0)
    .map((r) => ({ itemId: r.itemId!, qty: Number(r.qty) }));
