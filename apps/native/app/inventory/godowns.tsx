import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  can,
  canSeeCosts,
  formatDate,
  formatINR,
  today,
  type GodownStockRow,
} from "@repo/core";
import {
  Badge,
  Button,
  Card,
  DateField,
  EmptyState,
  Header,
  ListRow,
  QueryView,
  Screen,
  Txt,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useGodownStock, useStockTransfers } from "@/data/godownHooks";
import { useFeature } from "@/data/queries";
import { space } from "@/theme";

/** Godown-wise stock (doc 37, T32): each godown's items, quantity and FIFO value, and transfers. */
export default function GodownStockScreen() {
  const on = useFeature("godowns");
  const { role } = useData();
  const [date, setDate] = useState(today());
  const stock = useGodownStock(date);
  const transfers = useStockTransfers();
  const costs = canSeeCosts(role);
  const canMove = !!role && (can(role, "purchase") || can(role, "accounts"));
  return (
    <Screen
      header={
        <Header
          close
          title="Godown stock"
          subtitle="Stock and value in each godown"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Godowns are switched off"
          message="Turn them on in Settings → Features."
        />
      ) : (
        <>
          {canMove ? (
            <Button
              write
              label="Move stock between godowns"
              icon="repeat"
              variant="primary"
              onPress={() => router.push("/inventory/transfer")}
            />
          ) : null}
          <DateField label="As on" value={date} onChange={setDate} />
          <QueryView query={stock}>
            {(rows) =>
              rows.length ? (
                <View style={{ gap: space.md }}>
                  {groups(rows).map((g) => (
                    <Card key={g.id} style={{ gap: space.xs }}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                        }}
                      >
                        <Txt variant="bodyStrong">{g.name}</Txt>
                        {costs ? <Txt>{formatINR(g.value)}</Txt> : null}
                      </View>
                      {g.rows.map((r, i) => (
                        <ListRow
                          key={r.itemId}
                          title={r.itemName}
                          subtitle={[
                            `${r.qty} ${r.unit}`,
                            r.minimum ? `min ${r.minimum}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          right={
                            <View style={{ alignItems: "flex-end", gap: 2 }}>
                              {costs ? <Txt>{formatINR(r.value)}</Txt> : null}
                              {r.low ? <Badge label="Low" tone="warn" /> : null}
                            </View>
                          }
                          last={i === g.rows.length - 1}
                          onPress={() => router.push(`/item/${r.itemId}`)}
                        />
                      ))}
                    </Card>
                  ))}
                </View>
              ) : (
                <EmptyState title="No stock on this date" />
              )
            }
          </QueryView>
          <Txt variant="heading">Stock transfers</Txt>
          <QueryView query={transfers}>
            {(rows) =>
              rows.length ? (
                <View>
                  {rows.map((t, i) => (
                    <ListRow
                      key={t.voucherId}
                      title={`${t.from} → ${t.to}`}
                      subtitle={[
                        t.number,
                        formatDate(t.date),
                        t.summary,
                        t.reason ?? "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      last={i === rows.length - 1}
                      onPress={() => router.push(`/voucher/${t.voucherId}`)}
                    />
                  ))}
                </View>
              ) : (
                <Txt tone="body">No stock moved between godowns yet.</Txt>
              )
            }
          </QueryView>
        </>
      )}
    </Screen>
  );
}

function groups(rows: GodownStockRow[]) {
  const by = new Map<
    string,
    { id: string; name: string; value: number; rows: GodownStockRow[] }
  >();
  for (const r of rows) {
    const g = by.get(r.godownId) ?? {
      id: r.godownId,
      name: r.godownName,
      value: 0,
      rows: [],
    };
    g.value += r.value;
    g.rows.push(r);
    by.set(r.godownId, g);
  }
  return [...by.values()];
}
