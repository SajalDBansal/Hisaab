import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import forge from "node-forge";
import { PDFDocument } from "pdf-lib";
import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";
import { P12Signer } from "@signpdf/signer-p12";
import signpdf from "@signpdf/signpdf";
import type { Db } from "../../db/client";
import { dscCertificates } from "../../db/schema/dsc";
import { AppError } from "../../lib/app-error";

/**
 * Digital signature on server PDFs (doc 37, T17).
 *
 * The owner uploads a PKCS#12 (.pfx/.p12) file with its password. Both are
 * sealed together with AES-256-GCM under DSC_SECRET_KEY (32 bytes, base64 or
 * hex), with the firm id as associated data so a sealed blob only opens for
 * its own firm. The password is kept (sealed) so the worker can sign without
 * anyone at the keyboard; neither is ever returned, logged or exported.
 */

/** The server key from DSC_SECRET_KEY: 32 bytes as base64 or 64 hex digits. */
export function dscKey(value: string): Buffer {
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text)
    ? Buffer.from(text, "hex")
    : Buffer.from(text, "base64");
  if (key.length !== 32)
    throw new Error(
      "DSC_SECRET_KEY must be 32 bytes (base64 or 64 hex digits).",
    );
  return key;
}

const aad = (firmId: string) => Buffer.from(`hisaab-dsc-v1:${firmId}`);

export type DscSecret = { pfx: Buffer; password: string };

export function sealDsc(key: Buffer, firmId: string, secret: DscSecret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(firmId));
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({
        pfx: secret.pfx.toString("base64"),
        password: secret.password,
      }),
    ),
    cipher.final(),
  ]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64")))
    .join(".");
}

export function unsealDsc(
  key: Buffer,
  firmId: string,
  sealed: string,
): DscSecret {
  const [version, iv = "", tag = "", data = ""] = sealed.split(".");
  if (version !== "v1") throw new Error("Unknown sealed certificate format.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64"),
  );
  decipher.setAAD(aad(firmId));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const json = JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(data, "base64")),
      decipher.final(),
    ]).toString("utf8"),
  ) as { pfx: string; password: string };
  return { pfx: Buffer.from(json.pfx, "base64"), password: json.password };
}

const nameOf = (name: forge.pki.Certificate["subject"]) =>
  String(
    name.getField("CN")?.value ??
      name.attributes.map((a) => `${a.shortName}=${a.value}`).join(", "),
  );

/** Open a PFX with its password and read the signing certificate's details. */
export function readPfx(pfx: Buffer, password: string) {
  const oids = forge.pki.oids;
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(pfx.toString("binary"))),
      false,
      password,
    );
  } catch {
    throw new AppError(
      "DSC_INVALID",
      "This isn't a .pfx/.p12 certificate file, or the password is wrong.",
      400,
    );
  }
  const keys = [oids.pkcs8ShroudedKeyBag, oids.keyBag].flatMap(
    (bagType) => p12.getBags({ bagType })[bagType as string] ?? [],
  );
  const key = keys[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  const certs = (p12.getBags({ bagType: oids.certBag })[oids.certBag] ?? [])
    .map((bag) => bag.cert)
    .filter((cert): cert is forge.pki.Certificate => !!cert);
  const cert = certs.find(
    (c) => !!key && (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n),
  );
  if (!key || !cert)
    throw new AppError(
      "DSC_INVALID",
      "This file has no RSA signing key with its certificate. Export the DSC with its private key.",
      400,
    );
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return {
    subject: nameOf(cert.subject),
    issuer: nameOf(cert.issuer),
    serial: cert.serialNumber,
    validFrom: cert.validity.notBefore,
    validTo: cert.validity.notAfter,
    fingerprint: createHash("sha256")
      .update(Buffer.from(der, "binary"))
      .digest("hex"),
  };
}

/** The firm's active certificate that is valid now, if any. */
export async function activeDsc(db: Pick<Db, "select">, firmId: string) {
  const now = new Date();
  const [row] = await db
    .select()
    .from(dscCertificates)
    .where(
      and(
        eq(dscCertificates.firmId, firmId),
        eq(dscCertificates.active, true),
        lte(dscCertificates.validFrom, now),
        gt(dscCertificates.validTo, now),
      ),
    )
    .limit(1);
  return row;
}

/** A visible "Digitally signed by … on …" line at the end of the page. */
export function stampHtml(html: string, signer: string, at: Date) {
  const when = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);
  const safe = signer
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const stamp = `<div style="margin:10px 0 0;padding:6px 10px;border:1px solid #1f6b47;border-radius:4px;color:#1f6b47;font:11px Arial,sans-serif;display:inline-block">Digitally signed by ${safe} on ${when} IST</div>`;
  return html.includes("</body>")
    ? html.replace("</body>", `${stamp}</body>`)
    : html + stamp;
}

/**
 * Sign a PDF: a detached PKCS#7 signature (adbe.pkcs7.detached, SHA-256) over
 * the file's ByteRange, with the certificate chain from the PFX.
 */
export async function signPdf(
  pdf: Buffer | Uint8Array,
  secret: DscSecret,
  signer: string,
) {
  const doc = await PDFDocument.load(pdf);
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: "Digitally signed",
    contactInfo: "",
    name: signer,
    location: "India",
    signatureLength: 16_384,
    appName: "Hisaab",
  });
  const prepared = Buffer.from(await doc.save({ useObjectStreams: false }));
  return signpdf.sign(
    prepared,
    new P12Signer(secret.pfx, { passphrase: secret.password }),
  );
}
