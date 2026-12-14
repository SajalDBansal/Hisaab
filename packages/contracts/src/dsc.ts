import { z } from "zod";
import { Id, IsoDateTime } from "./common";

// Digital signature certificates (doc 37, T17). Only public details ever leave the server.
export const DscCertificate = z.object({
  id: Id,
  subject: z.string(),
  issuer: z.string(),
  serial: z.string(),
  validFrom: IsoDateTime,
  validTo: IsoDateTime,
  /** Signs the firm's server PDFs. */
  active: z.boolean(),
  createdAt: IsoDateTime,
});
export const DscList = z.object({
  /** False when the server has no DSC_SECRET_KEY: uploads are refused. */
  available: z.boolean(),
  certificates: z.array(DscCertificate),
});
export const DscUpload = z.strictObject({
  /** The .pfx/.p12 file, base64. */
  file: z.base64("Pick the .pfx or .p12 file.").min(1).max(200_000),
  password: z.string().max(200),
});
export const DscActive = z.strictObject({ active: z.boolean() });
export type DscCertificate = z.infer<typeof DscCertificate>;
export type DscList = z.infer<typeof DscList>;
