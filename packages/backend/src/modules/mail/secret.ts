import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Mailbox passwords at rest (doc 37, T14): AES-256-GCM with MAIL_SECRET_KEY
 * (32 random bytes, base64; make one with `openssl rand -base64 32`). The
 * firm id is the associated data, so a sealed value copied to another firm's
 * row does not open. Format: `v1.<iv>.<tag>.<ciphertext>`, each base64.
 */
export function mailKey(base64: string | undefined): Buffer | undefined {
  if (!base64) return undefined;
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32)
    throw new Error(
      "MAIL_SECRET_KEY must be 32 bytes in base64 (openssl rand -base64 32).",
    );
  return key;
}

export function sealSecret(key: Buffer, firmId: string, plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(firmId));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    body.toString("base64"),
  ].join(".");
}

export function openSecret(key: Buffer, firmId: string, sealed: string) {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || body === undefined)
    throw new Error("The stored mailbox password is unreadable.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64"),
  );
  decipher.setAAD(Buffer.from(firmId));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
