import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { DscActive, DscList, DscUpload, IdParams } from "@repo/contracts";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { readPfx, sealDsc } from "@repo/backend/modules/dsc/dsc";

/**
 * Digital signature certificates (doc 37, T17). The settings right sees the
 * list; only the owner uploads, switches or removes a certificate. The sealed
 * file and its password are never selected into a reply.
 */
export async function dscRoutes(
  app: FastifyInstance,
  options: { db: Db; key?: Buffer },
) {
  const { db, key } = options;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const t = schema.dscCertificates;

  const list = async (firmId: string) => ({
    available: !!key,
    certificates: (
      await db
        .select({
          id: t.id,
          subject: t.subject,
          issuer: t.issuer,
          serial: t.serial,
          validFrom: t.validFrom,
          validTo: t.validTo,
          active: t.active,
          createdAt: t.createdAt,
        })
        .from(t)
        .where(eq(t.firmId, firmId))
        .orderBy(desc(t.createdAt))
    ).map((row) => ({
      ...row,
      validFrom: row.validFrom.toISOString(),
      validTo: row.validTo.toISOString(),
      createdAt: row.createdAt.toISOString(),
    })),
  });

  const ownerOnly = async (req: FastifyRequest) => {
    if (req.firm.role !== "owner")
      throw new AppError(
        "FORBIDDEN",
        "Only the owner of the firm can manage its digital signature.",
        403,
      );
  };
  const reply = { 200: DscList };

  typed.get(
    "/settings/dsc",
    {
      preHandler: app.inFirm("settings"),
      schema: { response: reply },
    },
    async (req) => list(req.firm.id),
  );

  typed.post(
    "/settings/dsc",
    {
      preHandler: [...app.inFirm("settings"), ownerOnly],
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: { body: DscUpload, response: reply },
    },
    async (req) => {
      if (!key)
        throw new AppError(
          "DSC_UNAVAILABLE",
          "Digital signatures are not set up on this server.",
          503,
        );
      const pfx = Buffer.from(req.body.file, "base64");
      const cert = readPfx(pfx, req.body.password);
      if (cert.validTo <= new Date())
        throw new AppError(
          "DSC_EXPIRED",
          "This certificate has expired. Upload a current one.",
          400,
        );
      await withFirmWrite(db, req.firm.id, async (tx) => {
        const [current] = await tx
          .select({ id: t.id })
          .from(t)
          .where(and(eq(t.firmId, req.firm.id), eq(t.active, true)));
        await tx.insert(t).values({
          id: crypto.randomUUID(),
          firmId: req.firm.id,
          ...cert,
          sealed: sealDsc(key, req.firm.id, {
            pfx,
            password: req.body.password,
          }),
          // The first certificate starts signing at once.
          active: !current,
          createdBy: req.user.id,
        });
      });
      return list(req.firm.id);
    },
  );

  typed.put(
    "/settings/dsc/:id/active",
    {
      preHandler: [...app.inFirm("settings"), ownerOnly],
      schema: { params: IdParams, body: DscActive, response: reply },
    },
    async (req) => {
      await withFirmWrite(db, req.firm.id, async (tx) => {
        const mine = and(eq(t.firmId, req.firm.id), eq(t.id, req.params.id));
        const [row] = await tx.select({ id: t.id }).from(t).where(mine);
        if (!row)
          throw new AppError("NOT_FOUND", "Certificate not found.", 404);
        if (req.body.active)
          await tx
            .update(t)
            .set({ active: false })
            .where(and(eq(t.firmId, req.firm.id), eq(t.active, true)));
        await tx.update(t).set({ active: req.body.active }).where(mine);
      });
      return list(req.firm.id);
    },
  );

  typed.delete(
    "/settings/dsc/:id",
    {
      preHandler: [...app.inFirm("settings"), ownerOnly],
      schema: { params: IdParams, response: reply },
    },
    async (req) => {
      // Removed for good: the sealed key does not linger in the database.
      await db
        .delete(t)
        .where(and(eq(t.firmId, req.firm.id), eq(t.id, req.params.id)));
      return list(req.firm.id);
    },
  );
}
