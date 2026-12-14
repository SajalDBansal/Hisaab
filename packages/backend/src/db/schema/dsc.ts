import { boolean, index, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { moment, primaryId, stamps } from "./columns";

/**
 * Digital signature certificates (doc 37, T17). `sealed` is the uploaded
 * PKCS#12 file and its password, encrypted with AES-256-GCM under the server's
 * DSC_SECRET_KEY and bound to the firm; it never leaves the server. The other
 * columns are the certificate's public details for the list. Not exported with
 * the firm: key material stays out of every export.
 */
export const dscCertificates = pgTable(
  "dsc_certificates",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    subject: text("subject").notNull(),
    issuer: text("issuer").notNull(),
    serial: text("serial").notNull(),
    validFrom: moment("valid_from").notNull(),
    validTo: moment("valid_to").notNull(),
    /** SHA-256 of the certificate, hex. */
    fingerprint: text("fingerprint").notNull(),
    sealed: text("sealed").notNull(),
    /** The certificate that signs the firm's server PDFs; at most one. */
    active: boolean("active").notNull().default(false),
    createdBy: uuid("created_by").notNull(),
    ...stamps,
  },
  (t) => [index("dsc_certificates_firm_idx").on(t.firmId)],
);
