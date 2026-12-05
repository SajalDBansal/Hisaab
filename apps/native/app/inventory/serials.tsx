import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { formatDate, type SerialRow } from "@repo/core";
import {
  Badge,
  Card,
  EmptyState,
  Header,
  ListRow,
  QueryView,
  Screen,
  TextField,
  Txt,
} from "@/components";
import { useSerialReport } from "@/data/godownHooks";
import { useFeature } from "@/data/queries";
import { useDebounced } from "@/data/useDebounced";
import { space } from "@/theme";

const STATUS: Record<
  SerialRow["status"],
  { label: string; tone: "ok" | "neutral" | "warn" }
> = {
  "in-stock": { label: "In stock", tone: "ok" },
  sold: { label: "Sold", tone: "neutral" },
  out: { label: "Out", tone: "neutral" },
  "returned-to-supplier": { label: "Back to supplier", tone: "warn" },
};

const MOVE: Record<string, string> = {
  purchase: "Bought",
  sale: "Sold",
  "credit-note": "Returned by customer",
  "debit-note": "Returned to supplier",
  "delivery-note": "Sent on challan",
  transfer: "Moved",
  adjustment: "Stock correction",
};

/** Serial-wise report (doc 37, T33): find a serial, see where it is and every movement. */
export default function SerialReportScreen() {
  const on = useFeature("serials");
  const [search, setSearch] = useState("");
  const query = useSerialReport(useDebounced(search, 300));
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Screen
      header={
        <Header
          close
          title="Serial numbers"
          subtitle="Where each unit is, and its history"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Serial numbers are switched off"
          message="Turn them on in Settings → Features."
        />
      ) : (
        <>
          <TextField
            label="Search"
            value={search}
            onChangeText={setSearch}
            placeholder="Serial / IMEI number or item"
          />
          <QueryView query={query}>
            {(rows) =>
              rows.length ? (
                <View style={{ gap: space.sm }}>
                  {rows.map((r) => {
                    const key = `${r.itemId}|${r.serial}`;
                    return (
                      <Card key={key} style={{ gap: space.xs }}>
                        <ListRow
                          title={r.serial}
                          subtitle={[r.itemName, r.godownName ?? ""]
                            .filter(Boolean)
                            .join(" · ")}
                          right={
                            <Badge
                              label={STATUS[r.status].label}
                              tone={STATUS[r.status].tone}
                            />
                          }
                          onPress={() => setOpen(open === key ? null : key)}
                          last
                        />
                        {open === key
                          ? r.history.map((h, i) => (
                              <Txt
                                key={i}
                                variant="small"
                                tone="body"
                                accessibilityRole="link"
                                onPress={() =>
                                  router.push(`/voucher/${h.voucherId}`)
                                }
                              >
                                {`${formatDate(h.date)} · ${MOVE[h.type] ?? h.type} · ${h.number}${h.direction === "out" ? "" : ` · ${h.godownName}`}`}
                              </Txt>
                            ))
                          : null}
                      </Card>
                    );
                  })}
                </View>
              ) : (
                <EmptyState
                  title={search ? "No serial matches" : "No serial numbers yet"}
                />
              )
            }
          </QueryView>
        </>
      )}
    </Screen>
  );
}
