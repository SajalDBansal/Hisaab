import {
  canSeeCosts,
  formatINR,
  godownName,
  type Production,
} from "@repo/core";
import { Card, KeyValue } from "@/components";
import { useData } from "@/data/DataProvider";
import { useGodowns } from "@/data/godownHooks";
import { useItems, useParties } from "@/data/queries";

/** What a production used and made (doc 37, T40), or goods processed by a job worker (T41). */
export function ProductionCard({ production }: { production: Production }) {
  const { role } = useData();
  const godowns = useGodowns();
  const items = useItems();
  const parties = useParties();
  const costs = canSeeCosts(role);
  const item = (id: string) => items.data?.find((r) => r.item.id === id)?.item;
  const used = new Map<string, { qty: number; cost: number }>();
  for (const c of production.components) {
    const row = used.get(c.itemId) ?? { qty: 0, cost: 0 };
    row.qty = Math.round((row.qty + c.qty) * 1000) / 1000;
    row.cost += c.stockCost;
    used.set(c.itemId, row);
  }
  const made = item(production.itemId);
  return (
    <Card style={{ gap: 0 }}>
      <KeyValue
        label="Made"
        value={`${production.qty} ${made?.unit ?? ""} ${made?.name ?? "Item"}`}
      />
      {production.jobWorkerId ? (
        <KeyValue
          label="Job worker"
          value={
            parties.data?.find((p) => p.party.id === production.jobWorkerId)
              ?.party.name ?? "Job worker"
          }
        />
      ) : null}
      <KeyValue
        label="Godown"
        value={godownName(godowns.data, production.godownId)}
      />
      {[...used].map(([id, row]) => (
        <KeyValue
          key={id}
          label={`Used ${item(id)?.name ?? "Item"}`}
          value={`${row.qty} ${item(id)?.unit ?? ""}${costs ? ` · ${formatINR(row.cost)}` : ""}`}
        />
      ))}
      {costs ? (
        <KeyValue
          label="Value of goods made"
          value={formatINR(production.stockCost)}
        />
      ) : null}
    </Card>
  );
}
