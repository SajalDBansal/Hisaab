import { router } from "expo-router";
import { View } from "react-native";
import { can, canSeeCosts, formatDate, formatINR } from "@repo/core";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Header,
  ListRow,
  QueryView,
  Screen,
  Txt,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useJobWorkOrders, useJobWorkStock } from "@/data/manufacturingHooks";
import { useFeature } from "@/data/queries";
import { space } from "@/theme";

/** Job work (doc 37, T41): stock with job workers, material held for principals, orders outstanding. */
export default function JobWorkScreen() {
  const on = useFeature("jobWork");
  const { role } = useData();
  const orders = useJobWorkOrders();
  const stock = useJobWorkStock();
  const costs = canSeeCosts(role);
  const canEnter = !!role && (can(role, "purchase") || can(role, "accounts"));
  const go = (kind: string) =>
    router.push(`/inventory/job-work-entry?kind=${kind}`);
  return (
    <Screen
      header={
        <Header close title="Job work" subtitle="Material with job workers" />
      }
    >
      {!on ? (
        <EmptyState
          title="Job work is switched off"
          message="Turn it on in Settings → Features."
        />
      ) : (
        <>
          {canEnter ? (
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <Button
                  write
                  label="Send"
                  icon="arrow-up-right"
                  variant="primary"
                  onPress={() => go("send")}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  write
                  label="Receive"
                  icon="arrow-down-left"
                  onPress={() => go("receive")}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="Order" icon="plus" onPress={() => go("order")} />
              </View>
            </View>
          ) : null}
          <Txt variant="heading">Stock with parties</Txt>
          <QueryView query={stock}>
            {(rows) =>
              rows.length ? (
                <View>
                  {rows.map((r, i) => (
                    <ListRow
                      key={`${r.side}${r.partyId}${r.itemId}`}
                      title={`${r.itemName} · ${r.qty} ${r.unit}`}
                      subtitle={
                        r.side === "out"
                          ? `Yours, with ${r.partyName}`
                          : `${r.partyName}'s material, with you`
                      }
                      right={
                        r.side === "out" && costs ? (
                          <Txt>{formatINR(r.stockCost)}</Txt>
                        ) : null
                      }
                      last={i === rows.length - 1}
                    />
                  ))}
                </View>
              ) : (
                <Txt tone="body">
                  No material is with a job worker or principal.
                </Txt>
              )
            }
          </QueryView>
          <Txt variant="heading">Job work orders</Txt>
          <QueryView query={orders}>
            {(rows) =>
              rows.length ? (
                <View style={{ gap: space.sm }}>
                  {rows.map((o) => (
                    <Card key={o.voucherId} style={{ gap: 2 }}>
                      <ListRow
                        title={`${o.number} · ${o.partyName}`}
                        subtitle={[
                          o.side === "out" ? "To job worker" : "From principal",
                          formatDate(o.date),
                          o.dueDate ? `due ${formatDate(o.dueDate)}` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        right={
                          <Badge
                            label={
                              o.status === "done"
                                ? "Done"
                                : o.overdue
                                  ? "Overdue"
                                  : "Open"
                            }
                            tone={
                              o.status === "done"
                                ? "ok"
                                : o.overdue
                                  ? "warn"
                                  : "neutral"
                            }
                          />
                        }
                        last
                        onPress={() => router.push(`/voucher/${o.voucherId}`)}
                      />
                      {[
                        ...o.material.map((m) => ({
                          ...m,
                          what: o.side === "out" ? "sent" : "received",
                        })),
                        ...o.goods.map((g) => ({
                          ...g,
                          what: o.side === "out" ? "back" : "delivered",
                        })),
                      ].map((l, i) => (
                        <Txt key={i} variant="caption" tone="body">
                          {l.itemName}: {l.done} of {l.ordered} {l.unit}{" "}
                          {l.what}
                          {l.pending ? ` · ${l.pending} pending` : ""}
                        </Txt>
                      ))}
                    </Card>
                  ))}
                </View>
              ) : (
                <Txt tone="body">No job work orders yet.</Txt>
              )
            }
          </QueryView>
          <Txt variant="caption" tone="body">
            Job work is not a supply (CGST s.143): material sent stays in your
            stock at cost, and nothing is posted to the accounts.
          </Txt>
        </>
      )}
    </Screen>
  );
}
