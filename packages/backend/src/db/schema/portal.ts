import { index, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { moment, stamps } from "./columns";

/**
 * Customer/vendor portal links (doc 37, T15). The link's token is an HMAC of
 * the row id under a server key, so nothing secret is stored here; a link works
 * only while not revoked, not expired and the firm's `portal` feature is on.
 * Not exported with the firm: a restored firm gets new ids and makes new links.
 */
export const portalLinks = pgTable(
  "portal_links",
  {
    id: uuid("id").primaryKey(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    partyId: uuid("party_id").notNull(),
    expiresAt: moment("expires_at").notNull(),
    revokedAt: moment("revoked_at"),
    createdBy: uuid("created_by").notNull(),
    views: integer("views").notNull().default(0),
    lastViewedAt: moment("last_viewed_at"),
    /** Network part only (1.2.3.0), never the full address. */
    lastViewedIp: text("last_viewed_ip"),
    ...stamps,
  },
  (t) => [index("portal_links_party_idx").on(t.firmId, t.partyId)],
);
