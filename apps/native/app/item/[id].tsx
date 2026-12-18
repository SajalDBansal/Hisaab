import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  formatDate,
  formatINR,
  altQtyText,
  itemTaxType,
  taxTypeLabel,
  formatQty,
  type ItemDetail,
} from "@repo/core";
import {
  Avatar,
  Badge,
  Card,
  Header,
  IconButton,
  KeyValue,
  ListRow,
  PagedView,
  QueryView,
  Screen,
  Segmented,
  Txt,
  CustomFieldValuesView,
} from "@/components";
import { Button } from "@/components";
import { isVariantParent } from "@repo/core";
import {
  useItems,
  useCustomFields,
  useItem,
  useItemParties,
  useStockLots,
} from "@/data/queries";
import { TradeRateList } from "@/lists/TradeRateList";
import { useItemMovementPages } from "@/data/pagedQueries";
import { space } from "@/theme";
import { useGstMode } from "@/data/gstMode";

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = useItem(id);
  const movements = useItemMovementPages(id);
  return (
    <Screen
      header={
        <Header
          title="Item"
          right={
            <IconButton
              write
              icon="edit-2"
              label="Edit item"
              onPress={() => router.push(`/item/edit/${id}`)}
            />
          }
        />
      }
      onRefresh={() => {
        item.refetch();
        movements.query.refetch();
      }}
      refreshing={item.isRefetching}
      onEndReached={movements.loadMore}
    >
      <QueryView query={item}>
        {(d) => <ItemBody d={d} movements={movements} />}
      </QueryView>
    </Screen>
  );
}

function ItemBody({
  d,
  movements,
}: {
  d: ItemDetail;
  movements: ReturnType<typeof useItemMovementPages>;
}) {
  const stock = useStockLots();
  const gst = useGstMode();
  const customDefs = useCustomFields().data;
  const { item } = d;
  const margin =
    d.profit.salesValue > 0
      ? ((d.profit.profit / d.profit.salesValue) * 100).toFixed(1)
      : "0.0";
  return (
    <>
      <View style={{ flexDirection: "row", gap: 14 }}>
        <Avatar icon="package" size={64} />
        <View style={{ flex: 1, gap: 4 }}>
          <Txt variant="title">{item.name}</Txt>
          <Txt variant="small" tone="body">
            {item.group}
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Badge label={item.code} />
            {gst.on && item.hsn ? (
              <Badge
                label={`${item.kind === "service" ? "SAC" : "HSN"} ${item.hsn}`}
              />
            ) : null}
            {item.kind === "service" ? <Badge label="Service" /> : null}
            {item.notForSale ? <Badge label="Not for sale" /> : null}
            {(item.tags ?? []).map((t) => (
              <Badge key={t} label={`#${t}`} />
            ))}
            {gst.on ? (
              <Badge
                label={
                  itemTaxType(item) === "taxable"
                    ? `GST ${item.gstRate}%`
                    : taxTypeLabel(itemTaxType(item))
                }
              />
            ) : null}
            {d.lowStock ? <Badge label="Low stock" tone="warn" /> : null}
            {d.overStock ? <Badge label="Over stock" tone="warn" /> : null}
          </View>
          <View>
            <CustomFieldValuesView
              defs={customDefs}
              entity="item"
              values={item.customFields}
            />
          </View>
        </View>
      </View>

      {item.kind === "service" ? (
        <Card>
          <Txt variant="small" tone="body">
            Service: no stock is kept. It sells without a purchase and never
            appears in stock reports.
          </Txt>
        </Card>
      ) : (
        <View style={{ flexDirection: "row", gap: space.md }}>
          <Card style={{ flex: 1 }}>
            <Txt variant="small" tone="body">
              In stock
            </Txt>
            <Txt variant="title" num tone={d.lowStock ? "warn" : "ink"}>
              {d.qty} {item.unit}
            </Txt>
            {altQtyText(item, d.qty) ? (
              <Txt variant="caption" tone="body" num>
                {altQtyText(item, d.qty)}
              </Txt>
            ) : null}
            <Txt variant="caption" tone="body">
              Min {item.reorderLevel}
              {item.maxStock ? ` · Max ${item.maxStock}` : ""}
            </Txt>
          </Card>
          <Card style={{ flex: 1 }}>
            <Txt variant="small" tone="body">
              Stock value
            </Txt>
            <Txt variant="title" num adjustsFontSizeToFit numberOfLines={1}>
              {formatINR(d.value, { decimals: false })}
            </Txt>
            <Txt variant="caption" tone="body">
              at historical lot cost
            </Txt>
          </Card>
        </View>
      )}

      <VariantsSection d={d} />
      <ItemPartiesSection itemId={item.id} unit={item.unit} />

      {item.kind === "service" ? null : (
        <View>
          <Txt variant="heading">Stock lots</Txt>
          <QueryView query={stock}>
            {(lots) => (
              <>
                {lots
                  .filter((l) => l.itemId === item.id && l.qty !== 0)
                  .map((lot) => (
                    <ListRow
                      key={lot.id}
                      title={`${lot.bookScope === "gst" ? "GST" : "Non-GST"} | ${lot.number}`}
                      subtitle={`${lot.qty} ${item.unit} | Cost ${formatINR(Math.round(lot.unitCost))} / ${item.unit}${lot.batchNumber ? ` | Batch ${lot.batchNumber}` : ""}${lot.expiryDate ? ` | Expires ${formatDate(lot.expiryDate)}` : ""}`}
                      right={<Txt>{formatINR(lot.value)}</Txt>}
                    />
                  ))}
              </>
            )}
          </QueryView>
        </View>
      )}
      <View>
        <Txt variant="heading" style={{ marginBottom: space.xs }}>
          Prices and units
        </Txt>
        <KeyValue
          label="Purchase price"
          value={formatINR(item.purchasePrice)}
        />
        <KeyValue label="Sale price" value={formatINR(item.salePrice)} />
        <KeyValue label="MRP" value={formatINR(item.mrp)} />
        <KeyValue
          label="Unit"
          value={
            item.altUnit
              ? `${item.unit} · 1 ${item.altUnit.name} = ${item.altUnit.factor} ${item.unit}`
              : item.unit
          }
        />
        {item.kind === "service" ? null : (
          <KeyValue label="Stock in units" value={formatQty(item, d.qty)} />
        )}
        {item.batch ? (
          <KeyValue
            label={`Batch ${item.batch.number}`}
            value={`Expires ${formatDate(item.batch.expiry)}`}
          />
        ) : null}
      </View>

      <Card style={{ gap: space.xs }}>
        <Txt variant="heading">Profit so far</Txt>
        <KeyValue label="Sold" value={`${d.profit.soldQty} ${item.unit}`} />
        <KeyValue label="Sales value" value={formatINR(d.profit.salesValue)} />
        <KeyValue
          label="Historical cost of goods sold"
          value={formatINR(d.profit.cost)}
        />
        <KeyValue
          label="Gross profit"
          value={`${formatINR(d.profit.profit)} · ${margin}%`}
          strong
        />
      </Card>

      <View>
        <Txt variant="heading" style={{ marginBottom: space.xs }}>
          Stock movements
        </Txt>
        <PagedView list={movements} noun="movements">
          {({ items: list }) =>
            list.length === 0 ? (
              <Txt variant="small" tone="body">
                No movements yet.
              </Txt>
            ) : (
              list.map((m, i) => (
                <ListRow
                  key={`${m.voucherId}-${i}`}
                  title={m.number}
                  subtitle={`${m.type === "sale" ? "Sale" : "Purchase"} · ${formatDate(m.date)}${m.entered ? ` · billed as ${m.entered}` : ""}`}
                  onPress={() => router.push(`/voucher/${m.voucherId}`)}
                  right={
                    <Txt
                      variant="bodyStrong"
                      num
                      tone={m.qty > 0 ? "get" : "give"}
                      style={{ fontWeight: "600" }}
                    >
                      {m.qty > 0 ? "+" : "−"}
                      {Math.abs(m.qty)} {item.unit}
                    </Txt>
                  }
                  last={i === list.length - 1}
                />
              ))
            )
          }
        </PagedView>
      </View>
    </>
  );
}

/** Who supplies this product (rate, stock left from each) and who buys it. */
function ItemPartiesSection({
  itemId,
  unit,
}: {
  itemId: string;
  unit: string;
}) {
  const parties = useItemParties(itemId);
  const [tab, setTab] = useState<"supplier" | "customer">("supplier");
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="heading">Suppliers and customers</Txt>
      <QueryView query={parties}>
        {({ suppliers, customers, openingStock }) => {
          // Sales staff don't see purchase rates: customers only.
          const shown = suppliers ? tab : "customer";
          return (
            <>
              {suppliers && customers ? (
                <Segmented
                  options={[
                    {
                      value: "supplier",
                      label: `Suppliers · ${suppliers.length}`,
                    },
                    {
                      value: "customer",
                      label: `Customers · ${customers.length}`,
                    },
                  ]}
                  value={tab}
                  onChange={setTab}
                />
              ) : null}
              {shown === "supplier" && openingStock && openingStock.qty > 0 ? (
                <Txt variant="caption" tone="body">
                  {`Opening stock, no supplier: ${openingStock.qty} ${unit} on hand.`}
                </Txt>
              ) : null}
              <TradeRateList
                key={shown}
                rows={(shown === "supplier" ? suppliers : customers) ?? []}
                type={shown}
                view="item"
                emptyTitle={
                  shown === "supplier" ? "No purchases yet" : "No sales yet"
                }
                emptyMessage={
                  shown === "supplier"
                    ? "Suppliers appear here after the first purchase bill with this product."
                    : "Customers appear here after the first sale invoice with this product."
                }
              />
            </>
          );
        }}
      </QueryView>
    </View>
  );
}

/** Item variants (doc 37, T35): a parent lists its variants; a variant names its parent. */
function VariantsSection({ d }: { d: ItemDetail }) {
  const items = useItems();
  const { item } = d;
  const all = (items.data ?? []).map((r) => r);
  if (item.parentId) {
    const parent = all.find((r) => r.item.id === item.parentId)?.item;
    return (
      <Card style={{ gap: space.xs }}>
        <Txt variant="small" tone="body">
          Variant of
        </Txt>
        <ListRow
          title={parent?.name ?? "Its parent item"}
          subtitle={(item.variantValues ?? [])
            .map((v) => `${v.name} ${v.value}`)
            .join(" · ")}
          chevron
          last
          onPress={() => router.push(`/item/${item.parentId}`)}
        />
      </Card>
    );
  }
  const children = all.filter((r) => r.item.parentId === item.id);
  if (!isVariantParent(item))
    return d.qty === 0 && item.kind !== "service" ? (
      <Button
        write
        label="Make sizes, colours… (variants)"
        icon="layers"
        size="sm"
        onPress={() => router.push(`/item/variants/${item.id}`)}
      />
    ) : null;
  return (
    <Card style={{ gap: space.sm }}>
      <Txt variant="bodyStrong">Variants · {children.length}</Txt>
      <Txt variant="caption" tone="body">
        {(item.variantAttributes ?? [])
          .map((a) => `${a.name}: ${a.values.join(", ")}`)
          .join(" · ")}
        . Bills use the variants; this item holds no stock.
      </Txt>
      {children.map((r, i) => (
        <ListRow
          key={r.item.id}
          title={r.item.name}
          subtitle={`${r.item.code ? `${r.item.code} · ` : ""}${formatQty(r.item, r.qty)} in stock`}
          right={<Txt num>{formatINR(r.item.salePrice)}</Txt>}
          chevron
          last={i === children.length - 1}
          onPress={() => router.push(`/item/${r.item.id}`)}
        />
      ))}
      <Button
        write
        label="Add values"
        icon="plus"
        size="sm"
        onPress={() => router.push(`/item/variants/${item.id}`)}
      />
    </Card>
  );
}
