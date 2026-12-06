import { godownName, type JobWork, type Voucher } from "@repo/core";
import { Card, KeyValue } from "@/components";
import { useGodowns } from "@/data/godownHooks";
import { useItems, useParties } from "@/data/queries";
import { ProductionCard } from "./ProductionCard";

export const jobWorkTitle = (jw: JobWork) =>
  jw.kind === "order"
    ? "Job work order"
    : jw.side === "out"
      ? jw.kind === "send"
        ? "Material sent for job work"
        : "Received from job work"
      : jw.kind === "send"
        ? "Job work goods returned"
        : "Job work material received";

/** A job work entry (doc 37, T41): party, order, godown, items and any goods made. */
export function JobWorkCard({ v }: { v: Voucher }) {
  const jw = v.jobWork!;
  const items = useItems();
  const parties = useParties();
  const godowns = useGodowns();
  const item = (id: string) => items.data?.find((r) => r.item.id === id)?.item;
  const t = v.stockTransfer;
  const godown = t?.toJobWorkerId ? t.fromGodownId : t?.toGodownId;
  const material =
    jw.kind === "order"
      ? jw.side === "out"
        ? "To send"
        : "To receive"
      : jw.kind === "send"
        ? jw.side === "out"
          ? "Sent"
          : "Returned"
        : jw.side === "out"
          ? "Back unprocessed"
          : "Received";
  return (
    <>
      <Card style={{ gap: 0 }}>
        <KeyValue
          label={jw.side === "out" ? "Job worker" : "Principal"}
          value={
            parties.data?.find((p) => p.party.id === jw.partyId)?.party.name ??
            "Party"
          }
        />
        {jw.dueDate ? <KeyValue label="Due by" value={jw.dueDate} /> : null}
        {t ? (
          <KeyValue label="Godown" value={godownName(godowns.data, godown)} />
        ) : null}
        {jw.lines.map((l, i) => (
          <KeyValue
            key={`l${i}`}
            label={`${material}: ${item(l.itemId)?.name ?? "Item"}`}
            value={`${l.qty} ${item(l.itemId)?.unit ?? ""}`}
          />
        ))}
        {!v.production
          ? (jw.output ?? []).map((l, i) => (
              <KeyValue
                key={`o${i}`}
                label={`${jw.kind === "order" ? "Goods expected" : "Goods"}: ${item(l.itemId)?.name ?? "Item"}`}
                value={`${l.qty} ${item(l.itemId)?.unit ?? ""}`}
              />
            ))
          : null}
        {jw.note ? <KeyValue label="Note" value={jw.note} /> : null}
      </Card>
      {v.production ? <ProductionCard production={v.production} /> : null}
    </>
  );
}
