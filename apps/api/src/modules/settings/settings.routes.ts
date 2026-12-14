import {
  Branding,
  BrandingView,
  InvoiceSettings,
  InvoiceSettingsUpdate,
  InvoiceSettingsView,
  SalesControls,
  FirmFeaturesUpdate,
  FirmFeaturesView,
  SalesControlsView,
  TeamView,
  Role,
  TaxSectionsUpdate,
  TaxSectionsView,
} from "@repo/contracts";
import { can, taxSectionsProblem, updateInvoiceSettings } from "@repo/core";
import { loadTaxSections } from "@repo/backend/modules/features/taxSections.repo";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { loadReportBooks } from "@repo/backend/modules/reports/books";
import { loadBranding } from "@repo/backend/modules/branding/branding.repo";
import { loadFirmFeatures } from "@repo/backend/modules/features/features.repo";
import { loadGodowns } from "@repo/backend/modules/godowns/godowns.repo";
import { featureSwitchOffBlocker } from "@repo/core";
import { loadSalesControls } from "@repo/backend/modules/salesControls/salesControls.repo";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { expectedVersion } from "@repo/backend/modules/masters/shared";

const toRole = (value: string | null) => Role.safeParse(value).data ?? "viewer";

export async function settingsRoutes(
  app: FastifyInstance,
  options: { db: Db },
) {
  const db = options.db;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // Logo and signature printed on documents (doc 37, T16).
  typed.get(
    "/settings/branding",
    { preHandler: app.inFirm(), schema: { response: { 200: BrandingView } } },
    async (req) => loadBranding(db, req.firm.id),
  );

  typed.put(
    "/settings/branding",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: Branding, response: { 200: BrandingView } },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      return withFirmWrite(db, req.firm.id, async (tx) => {
        const current = await loadBranding(tx, req.firm.id);
        if (current.version !== version)
          throw new AppError(
            "EDITED_ELSEWHERE",
            "Someone changed the logo or signature. Reload and try again.",
            409,
          );
        await tx
          .insert(schema.firmBranding)
          .values({ firmId: req.firm.id, ...req.body })
          .onConflictDoUpdate({
            target: schema.firmBranding.firmId,
            set: {
              ...req.body,
              version: sql`${schema.firmBranding.version} + 1`,
              updatedAt: new Date(),
            },
          });
        return loadBranding(tx, req.firm.id);
      });
    },
  );
  // Credit control (doc 37, T11): every member reads it (the sale form needs it).
  typed.get(
    "/settings/sales-controls",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: SalesControlsView } },
    },
    async (req) => loadSalesControls(db, req.firm.id),
  );

  // TDS and TCS sections (doc 37, T29): every member reads them (entry screens
  // offer them); the settings right changes the list.
  typed.get(
    "/settings/tax-sections",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: TaxSectionsView } },
    },
    async (req) => loadTaxSections(db, req.firm.id),
  );

  typed.put(
    "/settings/tax-sections",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: TaxSectionsUpdate, response: { 200: TaxSectionsView } },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      const problem = taxSectionsProblem(req.body.sections);
      if (problem) throw new AppError("INVALID_TAX_SECTIONS", problem, 422);
      return withFirmWrite(db, req.firm.id, async (tx) => {
        const current = await loadTaxSections(tx, req.firm.id);
        if (current.version !== version)
          throw new AppError(
            "EDITED_ELSEWHERE",
            "Someone changed the tax sections. Reload and try again.",
            409,
          );
        const sections = req.body.sections;
        await tx
          .insert(schema.firmTaxSections)
          .values({ firmId: req.firm.id, sections })
          .onConflictDoUpdate({
            target: schema.firmTaxSections.firmId,
            set: {
              sections,
              version: sql`${schema.firmTaxSections.version} + 1`,
              updatedAt: new Date(),
            },
          });
        return loadTaxSections(tx, req.firm.id);
      });
    },
  );

  // Optional modules (doc 37, Phase 3): every member reads them (screens depend
  // on them); the owner and roles with the settings right change them.
  typed.get(
    "/settings/features",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: FirmFeaturesView } },
    },
    async (req) => loadFirmFeatures(db, req.firm.id),
  );

  typed.put(
    "/settings/features",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: FirmFeaturesUpdate, response: { 200: FirmFeaturesView } },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      return withFirmWrite(db, req.firm.id, async (tx) => {
        const current = await loadFirmFeatures(tx, req.firm.id);
        if (current.version !== version)
          throw new AppError(
            "EDITED_ELSEWHERE",
            "Someone changed the features. Reload and try again.",
            409,
          );
        const features = { ...current.features, ...req.body };
        // Switching the portal off ends every link for good (doc 37, T15).
        if (current.features.portal && !features.portal)
          await tx
            .update(schema.portalLinks)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(schema.portalLinks.firmId, req.firm.id),
                isNull(schema.portalLinks.revokedAt),
              ),
            );
        // Godowns can't go off while stock sits outside the main godown (doc 37, T32).
        // Serials can't go off while items track them (doc 37, T33).
        if (
          (current.features.godowns && features.godowns === false) ||
          (current.features.serials && features.serials === false) ||
          // Job work can't go off while stock is with a job worker (doc 37, T41).
          (current.features.jobWork && features.jobWork === false)
        ) {
          const books = await loadReportBooks(tx, req.firm.id);
          const blocked = featureSwitchOffBlocker(
            { ...books, godowns: await loadGodowns(tx, req.firm.id) },
            current.features,
            features,
          );
          if (blocked) throw new AppError("FEATURE_IN_USE", blocked, 409);
        }
        await tx
          .insert(schema.firmFeatures)
          .values({ firmId: req.firm.id, features })
          .onConflictDoUpdate({
            target: schema.firmFeatures.firmId,
            set: {
              features,
              version: sql`${schema.firmFeatures.version} + 1`,
              updatedAt: new Date(),
            },
          });
        return loadFirmFeatures(tx, req.firm.id);
      });
    },
  );

  typed.put(
    "/settings/sales-controls",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: SalesControls, response: { 200: SalesControlsView } },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      return withFirmWrite(db, req.firm.id, async (tx) => {
        const current = await loadSalesControls(tx, req.firm.id);
        if (current.version !== version)
          throw new AppError(
            "EDITED_ELSEWHERE",
            "Someone changed credit control. Reload and try again.",
            409,
          );
        await tx
          .insert(schema.salesControls)
          .values({ firmId: req.firm.id, ...req.body })
          .onConflictDoUpdate({
            target: schema.salesControls.firmId,
            set: {
              ...req.body,
              version: sql`${schema.salesControls.version} + 1`,
              updatedAt: new Date(),
            },
          });
        return loadSalesControls(tx, req.firm.id);
      });
    },
  );

  typed.patch(
    "/settings/invoice",
    {
      preHandler: app.inFirm("settings"),
      schema: {
        body: InvoiceSettingsUpdate,
        response: { 200: InvoiceSettings },
      },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${req.firm.id}, 0))`,
        );
        const books = await loadReportBooks(tx, req.firm.id);
        let settings;
        try {
          settings = updateInvoiceSettings(books, req.body);
        } catch (error) {
          throw new AppError("INVALID_SETTINGS", (error as Error).message, 400);
        }
        if (settings.bankLedgerId) {
          const [bank] = await tx
            .select()
            .from(schema.ledgers)
            .where(
              and(
                eq(schema.ledgers.firmId, req.firm.id),
                eq(schema.ledgers.id, settings.bankLedgerId),
                eq(schema.ledgers.kind, "bank"),
                isNull(schema.ledgers.deletedAt),
              ),
            );
          if (!bank)
            throw new AppError(
              "INVALID_BANK",
              "Select a bank account belonging to this firm.",
              400,
            );
        }
        await tx
          .update(schema.invoiceSettings)
          .set({
            ...settings,
            bankLedgerId: settings.bankLedgerId || null,
            version: sql`${schema.invoiceSettings.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(schema.invoiceSettings.firmId, req.firm.id));
        return settings;
      }),
  );

  typed.get(
    "/settings/team",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: TeamView } },
    },
    async (req) => {
      const manage = can(req.firm.role, "team");
      const rows = await db
        .select({
          id: schema.member.id,
          userId: schema.user.id,
          name: schema.user.name,
          phone: schema.user.phoneNumber,
          email: schema.user.email,
          role: schema.member.role,
        })
        .from(schema.member)
        .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
        .where(
          and(
            eq(schema.member.organizationId, req.firm.id),
            manage ? undefined : eq(schema.member.userId, req.user.id),
          ),
        )
        .orderBy(asc(schema.member.createdAt));
      const invitations = manage
        ? await db
            .select()
            .from(schema.invitation)
            .where(
              and(
                eq(schema.invitation.organizationId, req.firm.id),
                eq(schema.invitation.status, "pending"),
                gt(schema.invitation.expiresAt, new Date()),
              ),
            )
        : [];
      const member = rows.find((row) => row.userId === req.user.id);
      if (!member)
        throw new AppError(
          "FORBIDDEN",
          "You no longer belong to this firm.",
          403,
        );
      return {
        currentUserId: member.id,
        members: [
          ...rows.map((row) => ({
            ...row,
            phone: row.phone ?? "",
            role: toRole(row.role),
            active: true,
          })),
          ...invitations.map((row) => ({
            id: row.id,
            name: row.email,
            email: row.email,
            phone: "",
            role: toRole(row.role),
            active: false,
          })),
        ],
      };
    },
  );
  app.withTypeProvider<ZodTypeProvider>().get(
    "/settings/invoice",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: InvoiceSettingsView } },
    },
    async (req) => {
      const books = await loadReportBooks(options.db, req.firm.id);
      const bank = books.ledgers.find(
        (row) => row.id === books.invoiceSettings.bankLedgerId,
      );
      return { ...books.invoiceSettings, bankName: bank?.name ?? "" };
    },
  );
}
