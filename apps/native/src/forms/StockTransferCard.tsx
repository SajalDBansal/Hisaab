import { godownName, type StockTransfer } from "@repo/core";
import { Card, KeyValue } from "@/components";
import { useGodowns } from "@/data/godownHooks";
import { useItems } from "@/data/queries";

/** What a stock transfer moved (doc 37, T32): godowns and each item's quantity. */
export function StockTransferCard({ transfer }: { transfer: StockTransfer }) {
  const godowns = useGodowns();
  const items = useItems();
  const byItem = new Map<string, number>();
  for (const line of transfer.lines)
    byItem.set(
      line.itemId,
      Math.round(((byItem.get(line.itemId) ?? 0) + line.qty) * 1000) / 1000,
    );
  const item = (id: string) => items.data?.find((r) => r.item.id === id)?.item;
  return (
    <Card style={{ gap: 0 }}>
      <KeyValue
        label="From"
        value={godownName(godowns.data, transfer.fromGodownId)}
      />
      <KeyValue
        label="To"
        value={godownName(godowns.data, transfer.toGodownId)}
      />
      {[...byItem].map(([id, qty]) => (
        <KeyValue
          key={id}
          label={item(id)?.name ?? "Item"}
          value={`${qty} ${item(id)?.unit ?? ""}`.trim()}
        />
      ))}
      {transfer.reason ? (
        <KeyValue label="Reason" value={transfer.reason} />
      ) : null}
    </Card>
  );
}
