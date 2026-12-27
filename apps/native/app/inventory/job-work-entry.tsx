import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { today, tracksStock } from "@repo/core";
import {
  Button,
  DateField,
  EmptyState,
  Header,
  PickerSheet,
  Screen,
  Segmented,
  SelectField,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useJobWorkEntry, useJobWorkOrders } from "@/data/manufacturingHooks";
import { useFeature, useItems, useParties } from "@/data/queries";
import { GodownField } from "@/forms/GodownField";
import { StockRows, filledRows, type StockRow } from "@/forms/StockRows";
import { space } from "@/theme";

type Kind = "order" | "send" | "receive";
type Side = "out" | "in";

const TITLES: Record<Side, Record<Kind, string>> = {
  out: {
    order: "Job work order",
    send: "Send material to a job worker",
    receive: "Receive from a job worker",
  },
  in: {
    order: "Job work order from a principal",
    send: "Return goods to a principal",
    receive: "Material from a principal",
  },
};

/**
 * A job work order or material entry (doc 37, T41). Out: material you send
 * stays in your stock at the job worker; what comes back is either the same
 * material or the processed goods made from it. In: a principal's material,
 * counted but not your stock. Nothing is posted.
 */
export default function JobWorkEntryScreen() {
  const params = useLocalSearchParams<{ kind?: Kind }>();
  const on = useFeature("jobWork");
  const [kind, setKind] = useState<Kind>(params.kind ?? "send");
  const [side, setSide] = useState<Side>("out");
  const [date, setDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [partyId, setPartyId] = useState<string>();
  const [orderId, setOrderId] = useState<string>();
  const [godownId, setGodownId] = useState<string>();
  const [lines, setLines] = useState<StockRow[]>([{ qty: "" }]);
  const [output, setOutput] = useState<StockRow[]>([{ qty: "" }]);
  const [madeItem, setMadeItem] = useState<string>();
  const [madeQty, setMadeQty] = useState("");
  const [used, setUsed] = useState<StockRow[]>([{ qty: "" }]);
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState<"party" | "order" | "made" | null>(
    null,
  );
  const parties = useParties();
  const items = useItems();
  const orders = useJobWorkOrders();
  const save = useJobWorkEntry();
  const party = parties.data?.find((p) => p.party.id === partyId)?.party;
  const open = (orders.data ?? []).filter(
    (o) => o.status === "open" && o.partyId === partyId && o.side === side,
  );
  const order = open.find((o) => o.voucherId === orderId);
  const made = items.data?.find((r) => r.item.id === madeItem)?.item;
  const processed = kind === "receive" && side === "out";
  const delivers = kind === "order" || (kind === "send" && side === "in");
  const submit = async () => {
    if (!partyId)
      return showError("Couldn't save", "Pick the job worker or principal.");
    const material = filledRows(lines);
    const goods = filledRows(output);
    try {
      const saved = await save.mutateAsync(
        kind === "order"
          ? {
              kind,
              side,
              date,
              partyId,
              lines: material,
              ...(goods.length ? { output: goods } : {}),
              ...(dueDate ? { dueDate } : {}),
              ...(note.trim() ? { note: note.trim() } : {}),
            }
          : {
              kind,
              side,
              date,
              partyId,
              ...(orderId ? { orderId } : {}),
              ...(side === "out" ? { godownId } : {}),
              lines: material,
              ...(delivers && goods.length ? { output: goods } : {}),
              ...(processed && madeItem && Number(madeQty) > 0
                ? {
                    made: {
                      itemId: madeItem,
                      qty: Number(madeQty),
                      components: filledRows(used),
                    },
                  }
                : {}),
              ...(note.trim() ? { note: note.trim() } : {}),
            },
      );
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
          title={TITLES[side][kind]}
          subtitle="Job work · no tax, nothing posted"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Job work is switched off"
          message="Turn it on in Settings → Features."
        />
      ) : (
        <View style={{ gap: space.md }}>
          <Segmented<Kind>
            value={kind}
            onChange={setKind}
            options={[
              { value: "send", label: "Send" },
              { value: "receive", label: "Receive" },
              { value: "order", label: "Order" },
            ]}
          />
          <Segmented<Side>
            value={side}
            onChange={(s) => {
              setSide(s);
              setOrderId(undefined);
            }}
            options={[
              { value: "out", label: "To a job worker" },
              { value: "in", label: "For a principal" },
            ]}
          />
          <DateField value={date} onChange={setDate} />
          <SelectField
            label={side === "out" ? "Job worker" : "Principal"}
            value={party?.name}
            placeholder="Pick a party"
            onPress={() => setPicking("party")}
          />
          {kind === "order" ? (
            <DateField
              label="Due by (optional)"
              value={dueDate || date}
              onChange={setDueDate}
            />
          ) : open.length ? (
            <SelectField
              label="Against order (optional)"
              value={order ? order.number : undefined}
              placeholder="No order"
              onPress={() => setPicking("order")}
            />
          ) : null}
          {side === "out" && kind !== "order" ? (
            <GodownField
              label={kind === "send" ? "From godown" : "Into godown"}
              value={godownId}
              onChange={setGodownId}
            />
          ) : null}
          <Txt variant="bodyStrong">
            {kind === "order"
              ? side === "out"
                ? "Material to send"
                : "Material the principal sends"
              : kind === "send"
                ? side === "out"
                  ? "Material sent"
                  : "Material returned"
                : side === "out"
                  ? "Material back unprocessed (optional)"
                  : "Material received"}
          </Txt>
          <StockRows rows={lines} onChange={setLines} label="Item" />
          {delivers ? (
            <>
              <Txt variant="bodyStrong">
                {kind === "order"
                  ? side === "out"
                    ? "Goods to come back (optional)"
                    : "Goods to deliver (optional)"
                  : "Goods delivered (optional)"}
              </Txt>
              <StockRows rows={output} onChange={setOutput} label="Goods" />
            </>
          ) : null}
          {processed ? (
            <>
              <Txt variant="bodyStrong">
                Processed goods received (optional)
              </Txt>
              <SelectField
                label="Goods made"
                value={made?.name}
                placeholder="Pick the item made"
                onPress={() => setPicking("made")}
              />
              <TextField
                label={`Quantity${made ? ` (${made.unit})` : ""}`}
                value={madeQty}
                keyboardType="decimal-pad"
                onChangeText={setMadeQty}
              />
              <Txt variant="caption" tone="body">
                Material the job worker used for them (from what you sent):
              </Txt>
              <StockRows
                rows={used}
                onChange={setUsed}
                label="Material"
                exclude={madeItem}
              />
            </>
          ) : null}
          <TextField
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={300}
          />
          <Txt variant="caption" tone="body">
            {side === "out"
              ? "Material sent stays yours at cost and leaves the godown; goods made by the job worker are valued at the material they used."
              : "A principal's material is not your stock: it is counted here only."}
          </Txt>
          <Button
            write
            label="Save"
            icon="check"
            variant="primary"
            loading={save.isPending}
            onPress={() => void submit()}
          />
        </View>
      )}
      <PickerSheet
        visible={picking === "party"}
        title={side === "out" ? "Job worker" : "Principal"}
        onClose={() => setPicking(null)}
        onSelect={(id) => {
          setPartyId(id);
          setOrderId(undefined);
          setPicking(null);
        }}
        options={(parties.data ?? []).map((r) => ({
          id: r.party.id,
          title: r.party.name,
          subtitle: r.party.city,
        }))}
      />
      <PickerSheet
        visible={picking === "order"}
        title="Job work order"
        onClose={() => setPicking(null)}
        onSelect={(id) => {
          setOrderId(id);
          setPicking(null);
        }}
        options={open.map((o) => ({
          id: o.voucherId,
          title: o.number,
          subtitle: o.goods
            .map((g) => `${g.itemName} ${g.pending} pending`)
            .join(", "),
        }))}
      />
      <PickerSheet
        visible={picking === "made"}
        title="Goods made"
        onClose={() => setPicking(null)}
        onSelect={(id) => {
          setMadeItem(id);
          setPicking(null);
        }}
        options={(items.data ?? [])
          .filter((r) => tracksStock(r.item) && !r.item.trackSerials)
          .map((r) => ({ id: r.item.id, title: r.item.name }))}
      />
    </Screen>
  );
}
