import { createHash, randomUUID } from "node:crypto";
import {
  BILL_SCAN_MAX_BYTES,
  BillScanInput,
  BillScanResult,
  BillScanStatus,
  RawBillScanSchema,
  type BillScanContentType,
} from "@repo/contracts";
import { reviewBillScan, today, type RawBillScan } from "@repo/core";
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Db } from "@repo/backend/db/client";
import { aiScanLog } from "@repo/backend/db/schema/aiScans";
import { firmProfile } from "@repo/backend/db/schema/firms";
import { items, parties } from "@repo/backend/db/schema/masters";
import { AppError } from "@repo/backend/lib/app-error";
import {
  loadFirmFeatures,
  requireFeature,
} from "@repo/backend/modules/features/features.repo";
import { BILL_SCAN_MODEL, type BillReader } from "./billReader";

/**
 * Model calls a firm may make per day. A bill costs a few rupees, so 30 a day
 * caps a runaway loop or a shared login at about ₹150; replays don't count.
 */
export const AI_SCANS_PER_DAY = 30;
/** A scan still "pending" after this long was cut off (server restart) and counts as failed. */
const STALE_PENDING_MS = 5 * 60_000;

/** The real type from the file's first bytes; the name or the app's word is not trusted. */
export function sniffBillType(bytes: Buffer): BillScanContentType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-")
    return "application/pdf";
  return null;
}

async function usedToday(db: Db, firmId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiScanLog)
    .where(and(eq(aiScanLog.firmId, firmId), eq(aiScanLog.day, today())));
  return row?.n ?? 0;
}

/** The firm's own suppliers and items, to match the bill against. */
async function reviewFor(db: Db, firmId: string, raw: RawBillScan) {
  const [profile, supplierRows, itemRows] = await Promise.all([
    db
      .select({ stateCode: firmProfile.stateCode })
      .from(firmProfile)
      .where(eq(firmProfile.firmId, firmId)),
    db
      .select({ id: parties.id, name: parties.name, gstin: parties.gstin })
      .from(parties)
      .where(
        and(
          eq(parties.firmId, firmId),
          eq(parties.type, "supplier"),
          isNull(parties.deletedAt),
        ),
      ),
    db
      .select({
        id: items.id,
        name: items.name,
        code: items.code,
        hsn: items.hsn,
        barcode: items.barcode,
        unit: items.unit,
        gstRate: items.gstRate,
      })
      .from(items)
      .where(and(eq(items.firmId, firmId), isNull(items.deletedAt))),
  ]);
  return reviewBillScan(raw, {
    firmStateCode: profile[0]?.stateCode ?? "",
    today: today(),
    parties: supplierRows,
    items: itemRows,
  });
}

/**
 * AI bill scanning (doc 37, T69): the purchase right, the aiScan switch and a
 * server API key. The answer is a draft for the purchase form; nothing is saved
 * in the books. The bill's bytes go to the model only and are not stored.
 */
export async function aiRoutes(
  app: FastifyInstance,
  options: { db: Db; billReader?: BillReader },
) {
  const { db, billReader } = options;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const access = app.inFirm("purchase");

  typed.get(
    "/ai/scan-bill",
    { preHandler: access, schema: { response: { 200: BillScanStatus } } },
    async (req) => {
      const firmId = req.firm.id;
      const monthStart = `${today().slice(0, 7)}-01`;
      const [{ features }, used, [month]] = await Promise.all([
        loadFirmFeatures(db, firmId),
        usedToday(db, firmId),
        db
          .select({
            scans: sql<number>`count(*)::int`,
            inputTokens: sql<number>`coalesce(sum(${aiScanLog.inputTokens}), 0)::int`,
            outputTokens: sql<number>`coalesce(sum(${aiScanLog.outputTokens}), 0)::int`,
          })
          .from(aiScanLog)
          .where(
            and(eq(aiScanLog.firmId, firmId), gte(aiScanLog.day, monthStart)),
          ),
      ]);
      return {
        featureOn: features.aiScan,
        configured: !!billReader,
        model: BILL_SCAN_MODEL,
        usedToday: used,
        limitPerDay: AI_SCANS_PER_DAY,
        month: month ?? { scans: 0, inputTokens: 0, outputTokens: 0 },
      };
    },
  );

  typed.post(
    "/ai/scan-bill",
    {
      preHandler: access,
      bodyLimit: 5_000_000,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: { body: BillScanInput, response: { 200: BillScanResult } },
    },
    async (req) => {
      const firmId = req.firm.id;
      await requireFeature(db, firmId, "aiScan");
      if (!billReader)
        throw new AppError(
          "AI_SCAN_NOT_SET_UP",
          "Bill scanning isn't set up on this server yet (no Anthropic API key).",
          503,
        );
      const bytes = Buffer.from(req.body.data, "base64");
      if (bytes.length > BILL_SCAN_MAX_BYTES)
        throw new AppError(
          "FILE_TOO_LARGE",
          "The file is larger than 3.5 MB. Take the photo again or use a smaller PDF.",
          413,
        );
      const actual = sniffBillType(bytes);
      if (!actual || actual !== req.body.contentType)
        throw new AppError(
          "FILE_TYPE",
          "Choose a JPG, PNG or WebP photo, or a PDF.",
          415,
        );
      const contentHash = createHash("sha256").update(bytes).digest("hex");

      await db
        .update(aiScanLog)
        .set({ status: "failed", error: "Stopped before it finished." })
        .where(
          and(
            eq(aiScanLog.firmId, firmId),
            eq(aiScanLog.status, "pending"),
            lt(aiScanLog.createdAt, new Date(Date.now() - STALE_PENDING_MS)),
          ),
        );
      const usage = async () => ({
        usedToday: await usedToday(db, firmId),
        limitPerDay: AI_SCANS_PER_DAY,
      });

      // The same file again (a retry, or a second tap): reuse the answer, no new call.
      const [earlier] = await db
        .select({ output: aiScanLog.output })
        .from(aiScanLog)
        .where(
          and(
            eq(aiScanLog.firmId, firmId),
            eq(aiScanLog.contentHash, contentHash),
            eq(aiScanLog.status, "ok"),
          ),
        )
        .orderBy(desc(aiScanLog.createdAt))
        .limit(1);
      const saved = RawBillScanSchema.safeParse(earlier?.output);
      if (saved.success)
        return {
          review: await reviewFor(db, firmId, saved.data),
          replay: true,
          sample: false,
          usage: await usage(),
        };

      // shortcut: two different files at the very same moment can pass one over the limit; a lock if it matters.
      if ((await usedToday(db, firmId)) >= AI_SCANS_PER_DAY)
        throw new AppError(
          "AI_SCAN_LIMIT",
          `This firm has used today's ${AI_SCANS_PER_DAY} bill scans. Try again tomorrow or fill the form yourself.`,
          429,
        );
      const id = randomUUID();
      const inserted = await db
        .insert(aiScanLog)
        .values({
          id,
          firmId,
          userId: req.user.id,
          day: today(),
          contentHash,
          model: BILL_SCAN_MODEL,
          status: "pending",
        })
        .onConflictDoNothing()
        .returning({ id: aiScanLog.id });
      if (!inserted.length)
        throw new AppError(
          "AI_SCAN_IN_PROGRESS",
          "This bill is already being scanned. Wait a moment.",
          409,
        );

      let reading;
      try {
        reading = await billReader({
          contentType: actual,
          data: req.body.data,
        });
      } catch (error) {
        // Only the kind of failure is kept: SDK messages can echo request details.
        const kind = error instanceof Error ? error.name : "Error";
        await db
          .update(aiScanLog)
          .set({ status: "failed", error: kind.slice(0, 80) })
          .where(eq(aiScanLog.id, id));
        req.log.warn({ scanId: id, kind }, "AI bill scan failed");
        throw new AppError(
          "AI_SCAN_FAILED",
          "The scan didn't work. Try again, or fill the form yourself.",
          502,
        );
      }
      const checked = RawBillScanSchema.safeParse(reading.output);
      await db
        .update(aiScanLog)
        .set({
          status: checked.success ? "ok" : "failed",
          model: reading.model.slice(0, 80),
          inputTokens: reading.inputTokens,
          outputTokens: reading.outputTokens,
          output: checked.success ? checked.data : null,
          error: checked.success ? null : "The answer didn't match the schema.",
        })
        .where(eq(aiScanLog.id, id));
      if (!checked.success)
        throw new AppError(
          "AI_SCAN_UNREADABLE",
          "The scan's answer couldn't be used. Try a clearer photo, or fill the form yourself.",
          502,
        );
      return {
        review: await reviewFor(db, firmId, checked.data),
        replay: false,
        sample: false,
        usage: await usage(),
      };
    },
  );
}
