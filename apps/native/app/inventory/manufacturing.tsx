import { router } from "expo-router";
import { View } from "react-native";
import { can, canSeeCosts, formatDate, formatINR } from "@repo/core";
import {
  Badge,
  Button,
  EmptyState,
  Header,
  ListRow,
  QueryView,
  Screen,
  Txt,
} from "@/components";
import { useData } from "@/data/DataProvider";
import { useBoms, useProductions } from "@/data/manufacturingHooks";
import { useFeature, useItems } from "@/data/queries";
import { space } from "@/theme";

/** Manufacturing (doc 37, T40): bills of materials and the production register. */
export default function ManufacturingScreen() {
  const on = useFeature("manufacturing");
  const { role } = useData();
  const boms = useBoms();
  const register = useProductions();
  const items = useItems();
  const costs = canSeeCosts(role);
  const canMake = !!role && (can(role, "purchase") || can(role, "accounts"));
  const name = (id: string) =>
    items.data?.find((r) => r.item.id === id)?.item.name ?? "Item";
  return (
    <Screen
      header={
        <Header
          close
          title="Manufacturing"
          subtitle="Bills of materials and production"
        />
      }
    >
      {!on ? (
        <EmptyState
          title="Manufacturing is switched off"
          message="Turn it on in Settings → Features."
        />
      ) : (
        <>
          {canMake ? (
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <Button
                  write
                  label="Record production"
                  icon="tool"
                  variant="primary"
                  onPress={() => router.push("/inventory/production")}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  label="New BOM"
                  icon="plus"
                  onPress={() => router.push("/inventory/bom")}
                />
              </View>
            </View>
          ) : null}
          <Txt variant="heading">Bills of materials</Txt>
          <QueryView query={boms}>
            {(rows) =>
              rows.length ? (
                <View>
                  {rows.map((b, i) => (
                    <ListRow
                      key={b.id}
                      title={name(b.itemId)}
                      subtitle={`${b.outputQty} made from ${b.components.length} component${b.components.length === 1 ? "" : "s"}`}
                      right={
                        b.active ? undefined : (
                          <Badge label="Off" tone="neutral" />
                        )
                      }
                      chevron
                      last={i === rows.length - 1}
                      onPress={() => router.push(`/inventory/bom?id=${b.id}`)}
                    />
                  ))}
                </View>
              ) : (
                <Txt tone="body">
                  No bills of materials yet. A BOM lists what one batch of a
                  finished item uses.
                </Txt>
              )
            }
          </QueryView>
          <Txt variant="heading">Production register</Txt>
          <QueryView query={register}>
            {(rows) =>
              rows.length ? (
                <View>
                  {rows.map((r, i) => (
                    <ListRow
                      key={r.voucherId}
                      title={`${r.itemName} · ${r.qty} ${r.unit}`}
                      subtitle={[
                        r.number,
                        formatDate(r.date),
                        r.godownName,
                        r.summary,
                      ].join(" · ")}
                      right={costs ? <Txt>{formatINR(r.stockCost)}</Txt> : null}
                      last={i === rows.length - 1}
                      onPress={() => router.push(`/voucher/${r.voucherId}`)}
                    />
                  ))}
                </View>
              ) : (
                <Txt tone="body">Nothing produced yet.</Txt>
              )
            }
          </QueryView>
        </>
      )}
    </Screen>
  );
}
