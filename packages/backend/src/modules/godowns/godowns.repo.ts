import { asc, eq } from "drizzle-orm";
import type { Bom, Godown } from "@repo/core";
import type { Db } from "../../db/client";
import { godowns } from "../../db/schema/catalog";
import { boms } from "../../db/schema/masters";

/** The firm's godowns (doc 37, T32), by name; the main godown is built in. */
export async function loadGodowns(
  db: Pick<Db, "select">,
  firmId: string,
): Promise<(Godown & { version: number })[]> {
  const rows = await db
    .select()
    .from(godowns)
    .where(eq(godowns.firmId, firmId))
    .orderBy(asc(godowns.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    ...(r.address ? { address: r.address } : {}),
    active: r.active,
    version: r.version,
  }));
}

/** The firm's bills of materials (doc 37, T40). */
export async function loadBoms(
  db: Pick<Db, "select">,
  firmId: string,
): Promise<(Bom & { version: number })[]> {
  const rows = await db
    .select()
    .from(boms)
    .where(eq(boms.firmId, firmId))
    .orderBy(asc(boms.createdAt));
  return rows.map((r) => ({
    id: r.id,
    itemId: r.itemId,
    outputQty: r.outputQty,
    components: r.components,
    ...(r.note ? { note: r.note } : {}),
    active: r.active,
    version: r.version,
  }));
}
