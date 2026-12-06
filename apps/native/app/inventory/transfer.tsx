import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { godownKey, serialsInStock, today, tracksStock } from "@repo/core";
import {
  Button,
  DateField,
  EmptyState,
  Header,
  IconButton,
  PickerSheet,
  Screen,
  SelectField,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useGodownStock, useStockTransfer } from "@/data/godownHooks";
import { useFeature, useItems, useStockLots } from "@/data/queries";
import { SerialPicker } from "@/forms/SerialFields";
import { GodownField } from "@/forms/GodownField";
import { space } from "@/theme";

type Row = { itemId?: string; qty: string; serials?: string[] };

/**
 * A stock transfer between godowns (doc 37, T32): oldest stock first from the
 * source godown, at cost, with no ledger postings.
 */
export default function StockTransferScreen() {
  const on = useFeature("godowns");
  const [date, setDate] = useState(today());
  const [from, setFrom] = useState<string | undefined>();
  const [to, setTo] = useState<string | undefined>();
  const [rows, setRows] = useState<Row[]>([{ qty: "" }]);
  const [reason, setReason] = useState("");
  const [picking, setPicking] = useState<number | null>(null);
  const items = useItems();
  const stock = useGodownStock(date);
  const move = useStockTransfer();
  // Serial-tracked goods move by serial number (doc 37, T33).
  const serialsOn = useFeature("serials");
  const lots = useStockLots(date);
  const tracked = (id?: string) =>
    !!items.data?.find((r) => r.item.id === id)?.item.trackSerials;
  const inFrom = (itemId: string) =>
    stock.data?.find(
      (r) => r.itemId === itemId && r.godownId === godownKey(from),
    );
  const itemName = (id?: string) =>
    items.data?.find((r) => r.item.id === id)?.item.name;
  const lines = rows
    .filter((r) => r.itemId && Number(r.qty) > 0)
    .map((r) => ({
      itemId: r.itemId!,
      qty: Number(r.qty),
      ...(r.serials?.length ? { serials: r.serials } : {}),
    }));
  const same = godownKey(from) === godownKey(to);
  const save = async () => {
    if (same)
      return showError("Couldn't move stock", "Pick two different godowns.");
    if (!lines.length)
      return showError(
        "Couldn't move stock",
        "Add an item and how many to move.",
      );
    try {
      const saved = await move.mutateAsync({
        date,
        fromGodownId: from,
        toGodownId: to,
        lines,
        reason: reason.trim() || undefined,
      });
      router.replace(`/voucher/${saved.id}`);
    } catch (error) {
      showError("Couldn't move stock", error);
    }
  };
  return (
    <Screen
      header={
        <Header
          close
          title="Stock transfer"
          subtitle="Move stock between godowns"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Godowns are switched off"
          message="Turn them on in Settings → Features."
        />
      ) : (
        <View style={{ gap: space.md }}>
          <DateField value={date} onChange={setDate} />
          <GodownField label="From godown" value={from} onChange={setFrom} />
          <GodownField label="To godown" value={to} onChange={setTo} />
          {same ? (
            <Txt variant="caption" tone="give">
              Pick two different godowns.
            </Txt>
          ) : null}
          {rows.map((row, index) => {
            const here = row.itemId ? inFrom(row.itemId) : undefined;
            return (
              <View key={index} style={{ gap: space.xs }}>
                <View
                  style={{
                    flexDirection: "row",
                    gap: space.sm,
                    alignItems: "flex-end",
                  }}
                >
                  <View style={{ flex: 2 }}>
                    <SelectField
                      label={`Item ${index + 1}`}
                      value={itemName(row.itemId)}
                      placeholder="Pick an item"
                      onPress={() => setPicking(index)}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Quantity"
                      value={row.qty}
                      keyboardType="decimal-pad"
                      onChangeText={(qty) =>
                        setRows((all) =>
                          all.map((r, i) => (i === index ? { ...r, qty } : r)),
                        )
                      }
                    />
                  </View>
                  {rows.length > 1 ? (
                    <IconButton
                      icon="trash-2"
                      label="Remove item"
                      onPress={() =>
                        setRows((all) => all.filter((_, i) => i !== index))
                      }
                    />
                  ) : null}
                </View>
                {serialsOn && tracked(row.itemId) ? (
                  <SerialPicker
                    available={serialsInStock(
                      lots.data ?? [],
                      row.itemId!,
                      from,
                    )}
                    value={row.serials ?? []}
                    onChange={(serials) =>
                      setRows((all) =>
                        all.map((r, i) =>
                          i === index
                            ? {
                                ...r,
                                serials,
                                qty: String(serials.length || ""),
                              }
                            : r,
                        ),
                      )
                    }
                  />
                ) : null}
                {row.itemId ? (
                  <Txt variant="caption" tone="body">
                    In {here?.godownName ?? "this godown"}: {here?.qty ?? 0}{" "}
                    {here?.unit ?? ""}
                  </Txt>
                ) : null}
              </View>
            );
          })}
          <Button
            label="Add another item"
            icon="plus"
            size="sm"
            onPress={() => setRows((all) => [...all, { qty: "" }])}
          />
          <TextField
            label="Reason (optional)"
            value={reason}
            onChangeText={setReason}
            maxLength={300}
          />
          <Txt variant="caption" tone="body">
            The oldest stock in the source godown moves first, at its cost.
            Nothing is posted to the accounts.
          </Txt>
          <Button
            label="Move stock"
            icon="check"
            variant="primary"
            loading={move.isPending}
            onPress={() => void save()}
          />
        </View>
      )}
      <PickerSheet
        visible={picking !== null}
        title="Item"
        onClose={() => setPicking(null)}
        onSelect={(id) => {
          setRows((all) =>
            all.map((r, i) => (i === picking ? { ...r, itemId: id } : r)),
          );
          setPicking(null);
        }}
        options={(items.data ?? [])
          .filter((r) => tracksStock(r.item))
          .map((r) => ({
            id: r.item.id,
            title: r.item.name,
            subtitle: `${inFrom(r.item.id)?.qty ?? 0} ${r.item.unit} in the source godown`,
          }))}
      />
    </Screen>
  );
}
