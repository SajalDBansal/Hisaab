import { eq } from "drizzle-orm";
import { activeSections, firmTaxSections, type TaxSection } from "@repo/core";
import type { Db } from "../../db/client";
import { firmTaxSections as firmTaxSectionsTable } from "../../db/schema/firms";
import { AppError } from "../../lib/app-error";
import { loadFirmFeatures } from "./features.repo";

/** The firm's TDS/TCS sections (doc 37, T29); the common ones and version 0 when never saved. */
export async function loadTaxSections(db: Pick<Db, "select">, firmId: string) {
  const [row] = await db
    .select()
    .from(firmTaxSectionsTable)
    .where(eq(firmTaxSectionsTable.firmId, firmId));
  return {
    sections: firmTaxSections(row?.sections as TaxSection[] | undefined),
    version: row?.version ?? 0,
  };
}

/**
 * Before a sale with TCS (doc 37, T28): the module must be on and the section
 * an active TCS section of the firm. Returns the features for the books.
 */
export async function checkSaleTcs(
  db: Pick<Db, "select">,
  firmId: string,
  tcs: { section: string } | null | undefined,
) {
  const saved = await loadFirmFeatures(db, firmId);
  if (!tcs) return saved;
  if (!saved.features.tcs)
    throw new AppError(
      "FEATURE_OFF",
      "TCS is switched off. Turn it on in Settings → Features.",
      409,
    );
  const { sections } = await loadTaxSections(db, firmId);
  if (!activeSections(sections, "tcs").some((s) => s.section === tcs.section))
    throw new AppError(
      "INVALID_TCS",
      `${tcs.section} is not an active TCS section. Check Settings → TDS and TCS.`,
      422,
    );
  return saved;
}
