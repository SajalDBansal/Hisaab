import { asc, eq } from "drizzle-orm";
import type { Godown } from "@repo/core";
import type { Db } from "../../db/client";
import { godowns } from "../../db/schema/catalog";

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
