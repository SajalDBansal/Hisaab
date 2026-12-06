import { eq } from "drizzle-orm";
import { featureOffMessage, firmFeatures, type FeatureKey } from "@repo/core";
import type { Db } from "../../db/client";
import { firmFeatures as firmFeaturesTable } from "../../db/schema/firms";
import { AppError } from "../../lib/app-error";

/** The firm's optional modules (doc 37, Phase 3); all off and version 0 when never set. */
export async function loadFirmFeatures(db: Pick<Db, "select">, firmId: string) {
  const [row] = await db
    .select()
    .from(firmFeaturesTable)
    .where(eq(firmFeaturesTable.firmId, firmId));
  return { features: firmFeatures(row?.features), version: row?.version ?? 0 };
}

/** Refuse a module's API when the firm has it switched off. */
export async function requireFeature(
  db: Pick<Db, "select">,
  firmId: string,
  key: FeatureKey,
) {
  const { features } = await loadFirmFeatures(db, firmId);
  if (!features[key])
    throw new AppError("FEATURE_OFF", featureOffMessage(key), 409);
}
