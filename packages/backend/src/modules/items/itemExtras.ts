import type { Item } from "@repo/core";

type ExtrasRow = {
  variantAttributes?: { name: string; values: string[] }[] | null;
  parentId?: string | null;
  variantValues?: { name: string; value: string }[] | null;
  kind: "goods" | "service";
  notForSale: boolean;
  tags: string[];
  maxStock: number | null;
  godownLevels?: Record<string, number> | null;
  trackSerials?: boolean;
  barcode?: string | null;
};

/**
 * Item master extras and maximum stock (doc 37, T37/T39) as the core item keeps
 * them: absent when unset, so goods without them read exactly as before.
 */
export const itemExtras = (
  row: ExtrasRow,
): Pick<
  Item,
  | "kind"
  | "notForSale"
  | "tags"
  | "maxStock"
  | "variantAttributes"
  | "parentId"
  | "variantValues"
  | "godownLevels"
  | "trackSerials"
  | "barcode"
> => ({
  ...(row.trackSerials ? { trackSerials: true } : {}),
  ...(row.barcode ? { barcode: row.barcode } : {}),
  ...(row.variantAttributes?.length
    ? { variantAttributes: row.variantAttributes }
    : {}),
  ...(row.parentId ? { parentId: row.parentId } : {}),
  ...(row.parentId && row.variantValues?.length
    ? { variantValues: row.variantValues }
    : {}),
  ...(row.kind === "service" ? { kind: "service" as const } : {}),
  ...(row.notForSale ? { notForSale: true } : {}),
  ...(row.tags?.length ? { tags: [...row.tags] } : {}),
  ...(row.maxStock ? { maxStock: row.maxStock } : {}),
  ...(row.godownLevels && Object.keys(row.godownLevels).length
    ? { godownLevels: { ...row.godownLevels } }
    : {}),
});

/** Columns for an item save. */
export const itemExtraColumns = (
  i: Pick<
    Item,
    | "kind"
    | "notForSale"
    | "tags"
    | "maxStock"
    | "godownLevels"
    | "trackSerials"
    | "barcode"
  >,
) => ({
  barcode: i.barcode || null,
  trackSerials: (i.trackSerials && i.kind !== "service") ?? false,
  kind: i.kind ?? "goods",
  notForSale: i.notForSale ?? false,
  tags: i.tags ?? [],
  maxStock: i.maxStock || null,
  godownLevels: cleanLevels(i.godownLevels),
});

/** Per-godown minimums (doc 37, T32) without zeros; null when none. */
function cleanLevels(levels: Record<string, number> | undefined) {
  const kept = Object.entries(levels ?? {}).filter(([, qty]) => qty > 0);
  return kept.length ? Object.fromEntries(kept) : null;
}
