import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import {
  IdParams,
  PortalBillParams,
  PortalData,
  PortalLinkCreate,
  PortalLinkView,
  PortalQuery,
  PortalTokenParams,
} from "@repo/contracts";
import {
  buildReport,
  PORTAL_ENTRY_TYPES,
  portalData,
  portalExpiry,
  portalHtml,
  portalPeriod,
  statementHtml,
  today,
  truncateIp,
} from "@repo/core";
import { schema, type Db } from "@repo/backend/db/client";
import { firmClosingOn } from "@repo/backend/modules/account-deletion/account-deletion";
import { AppError } from "@repo/backend/lib/app-error";
import {
  loadFirmFeatures,
  requireFeature,
} from "@repo/backend/modules/features/features.repo";
import { loadReportSnapshot } from "@repo/backend/modules/reports/books";
import { requestVoucherPdf } from "@repo/backend/modules/server-pdf/server-pdf.service";
import type { PdfStorage } from "@repo/backend/modules/server-pdf/storage";
import { printVoucher } from "@repo/backend/modules/vouchers/print";

/**
 * Customer/vendor portal (doc 37, T15).
 *
 * A link's token is `<link id, 16 bytes base64url>.<HMAC-SHA256(link id)>` under
 * a key derived from the server secret, so the database holds nothing that opens
 * a link and the firm can see its link again. Every public request re-checks:
 * the MAC (constant time), the row (not revoked, not expired), the firm's
 * `portal` feature and that the party still exists; every failure answers the
 * same 404. A party sees only its own ledger, open bills and entries.
 */
export function portalTokens(secret: string) {
  const key = Buffer.from(
    hkdfSync("sha256", secret, "", "hisaab-portal-link-v1", 32),
  );
  const mac = (id: string) =>
    createHmac("sha256", key).update(`portal:${id}`).digest();
  return {
    issue: (id: string) =>
      `${Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url")}.${mac(id).toString("base64url")}`,
    /** The link id when the MAC matches, else null. */
    verify(token: string): string | null {
      const [head = "", tail = ""] = token.split(".");
      const hex = Buffer.from(head, "base64url").toString("hex");
      if (hex.length !== 32) return null;
      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      const actual = Buffer.from(tail, "base64url");
      const expected = mac(id);
      return actual.length === expected.length &&
        timingSafeEqual(actual, expected)
        ? id
        : null;
    },
  };
}

const invalid = () =>
  new AppError(
    "PORTAL_LINK_INVALID",
    "This link has expired or was switched off. Ask the sender for a new one.",
    404,
  );

// Public pages: never cached or indexed, never leak the token in a Referer.
function privateHeaders(reply: FastifyReply, html = false) {
  reply.header("Cache-Control", "no-store");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("X-Robots-Tag", "noindex, nofollow");
  if (html)
    reply
      .type("text/html; charset=utf-8")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      );
}

export async function portalRoutes(
  app: FastifyInstance,
  options: {
    db: Db;
    secret: string;
    /** Where links point, e.g. https://api.hisaab.in/portal */
    publicUrl: string;
    pdfStorage?: PdfStorage;
  },
) {
  const { db, pdfStorage } = options;
  const tokens = portalTokens(options.secret);
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const urlOf = (id: string) =>
    `${options.publicUrl.replace(/\/$/, "")}/${tokens.issue(id)}`;

  async function activeLink(firmId: string, partyId: string) {
    const [row] = await db
      .select()
      .from(schema.portalLinks)
      .where(
        and(
          eq(schema.portalLinks.firmId, firmId),
          eq(schema.portalLinks.partyId, partyId),
          isNull(schema.portalLinks.revokedAt),
          gt(schema.portalLinks.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(schema.portalLinks.createdAt))
      .limit(1);
    return row;
  }

  const view = (row?: typeof schema.portalLinks.$inferSelect) => ({
    link: row
      ? {
          url: urlOf(row.id),
          expiresAt: row.expiresAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          views: row.views,
          lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
          lastViewedIp: row.lastViewedIp,
        }
      : null,
  });

  async function assertParty(firmId: string, partyId: string) {
    const [party] = await db
      .select({ id: schema.parties.id })
      .from(schema.parties)
      .where(
        and(
          eq(schema.parties.firmId, firmId),
          eq(schema.parties.id, partyId),
          isNull(schema.parties.deletedAt),
        ),
      );
    if (!party) throw new AppError("NOT_FOUND", "Party not found.", 404);
  }

  const revokeAll = (tx: Pick<Db, "update">, firmId: string, partyId: string) =>
    tx
      .update(schema.portalLinks)
      .set({ revokedAt: new Date(), version: sql`version + 1` })
      .where(
        and(
          eq(schema.portalLinks.firmId, firmId),
          eq(schema.portalLinks.partyId, partyId),
          isNull(schema.portalLinks.revokedAt),
        ),
      );

  // --- the firm's side: sharing books outside the firm needs the accounts right --

  typed.get(
    "/v1/parties/:id/portal-link",
    {
      preHandler: app.inFirm("accounts"),
      schema: { params: IdParams, response: { 200: PortalLinkView } },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { features } = await loadFirmFeatures(db, req.firm.id);
      if (!features.portal) return { link: null };
      return view(await activeLink(req.firm.id, req.params.id));
    },
  );

  // A new link replaces the party's old one, so a retry only makes a fresh link.
  typed.post(
    "/v1/parties/:id/portal-link",
    {
      preHandler: app.inFirm("accounts"),
      schema: {
        params: IdParams,
        body: PortalLinkCreate,
        response: { 200: PortalLinkView },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      await requireFeature(db, req.firm.id, "portal");
      await assertParty(req.firm.id, req.params.id);
      const row = await db.transaction(async (tx) => {
        await revokeAll(tx, req.firm.id, req.params.id);
        const [created] = await tx
          .insert(schema.portalLinks)
          .values({
            id: randomUUID(),
            firmId: req.firm.id,
            partyId: req.params.id,
            expiresAt: portalExpiry(new Date(), req.body.days),
            createdBy: req.user.id,
          })
          .returning();
        return created;
      });
      return view(row);
    },
  );

  typed.delete(
    "/v1/parties/:id/portal-link",
    {
      preHandler: app.inFirm("accounts"),
      schema: { params: IdParams, response: { 200: PortalLinkView } },
    },
    async (req) => {
      await revokeAll(db, req.firm.id, req.params.id);
      return { link: null };
    },
  );

  // --- the party's side: no session, read only, rate limited per address -----

  const limited = { rateLimit: { max: 60, timeWindow: "1 minute" } };

  async function resolve(token: string) {
    const id = tokens.verify(token);
    if (!id) throw invalid();
    const [row] = await db
      .select()
      .from(schema.portalLinks)
      .where(eq(schema.portalLinks.id, id));
    if (!row || row.revokedAt || row.expiresAt <= new Date()) throw invalid();
    if (await firmClosingOn(db, row.firmId)) throw invalid();
    const { features } = await loadFirmFeatures(db, row.firmId);
    if (!features.portal) throw invalid();
    const books = await loadReportSnapshot(db, row.firmId);
    if (!books.parties.some((p) => p.id === row.partyId)) throw invalid();
    return { row, books };
  }

  async function pageData(
    token: string,
    query: { from?: string; to?: string },
    ip: string,
  ) {
    const { row, books } = await resolve(token);
    await db
      .update(schema.portalLinks)
      .set({
        views: sql`${schema.portalLinks.views} + 1`,
        lastViewedAt: new Date(),
        lastViewedIp: truncateIp(ip),
      })
      .where(eq(schema.portalLinks.id, row.id));
    return {
      ...portalData({ books, partyId: row.partyId, asOf: today(), ...query }),
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  /** One of the party's own posted entries, else the same 404 as a bad link. */
  async function entryOf(token: string, entryId: string) {
    const { row, books } = await resolve(token);
    const entry = books.vouchers.find(
      (v) =>
        v.id === entryId &&
        v.partyId === row.partyId &&
        v.status === "posted" &&
        PORTAL_ENTRY_TYPES.includes(v.type),
    );
    if (!entry) throw invalid();
    return { row, entry };
  }

  typed.get(
    "/v1/portal/:token",
    {
      config: limited,
      schema: {
        params: PortalTokenParams,
        querystring: PortalQuery,
        response: { 200: PortalData },
      },
    },
    async (req, reply) => {
      privateHeaders(reply);
      return pageData(req.params.token, req.query, req.ip);
    },
  );

  typed.get(
    "/portal/:token",
    {
      config: limited,
      schema: { params: PortalTokenParams, querystring: PortalQuery },
    },
    async (req, reply) => {
      privateHeaders(reply, true);
      const data = PortalData.parse(
        await pageData(req.params.token, req.query, req.ip),
      );
      return portalHtml(data, `/portal/${req.params.token}`, {
        pdf: !!pdfStorage,
      });
    },
  );

  typed.get(
    "/portal/:token/statement",
    {
      config: limited,
      schema: { params: PortalTokenParams, querystring: PortalQuery },
    },
    async (req, reply) => {
      privateHeaders(reply, true);
      const { row, books } = await resolve(req.params.token);
      const party = books.parties.find((p) => p.id === row.partyId);
      if (!party) throw invalid();
      const period = portalPeriod(
        books.firm.fyStart,
        today(),
        req.query.from,
        req.query.to,
      );
      const doc = buildReport(
        { ...books, costs: false },
        {
          report: "general-ledger",
          tax: "all",
          ...period,
          accountKey: `party:${party.id}`,
          includeNarration: false,
          includeZeroBalances: true,
        },
      );
      return statementHtml({ doc, firm: books.firm, party, ...period });
    },
  );

  typed.get(
    "/portal/:token/bills/:id",
    { config: limited, schema: { params: PortalBillParams } },
    async (req, reply) => {
      privateHeaders(reply, true);
      const { row, entry } = await entryOf(req.params.token, req.params.id);
      return (await printVoucher(db, row.firmId, entry.id)).html;
    },
  );

  typed.get(
    "/portal/:token/bills/:id/pdf",
    { config: limited, schema: { params: PortalBillParams } },
    async (req, reply) => {
      privateHeaders(reply, true);
      const { row, entry } = await entryOf(req.params.token, req.params.id);
      if (!pdfStorage)
        throw new AppError(
          "STORAGE_UNAVAILABLE",
          "PDF storage is not configured.",
          503,
        );
      const result = await requestVoucherPdf(
        { db, jobs: app.jobs, storage: pdfStorage },
        { firmId: row.firmId, voucherId: entry.id },
      );
      if (result.status === "ready") return reply.redirect(result.url);
      return reply
        .code(202)
        .send(
          `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preparing the PDF</title></head><body style="font:15px system-ui,sans-serif;padding:24px">${result.status === "failed" ? "The PDF could not be made. Please try again later." : "Preparing the PDF… this page refreshes by itself."}</body></html>`,
        );
    },
  );
}
