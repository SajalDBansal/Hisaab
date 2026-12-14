import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import forge from "node-forge";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  DEVELOPMENT_RECOVERY_EPOCH,
  RECOVERY_EPOCH_HEADER,
  newRequestId,
} from "@repo/contracts";
import { createDb, schema } from "@repo/backend/db/client";
import {
  dscKey,
  readPfx,
  sealDsc,
  signPdf,
  unsealDsc,
} from "@repo/backend/modules/dsc/dsc";
import { renderVoucherPdf } from "@repo/backend/modules/server-pdf/server-pdf.service";
import type { PdfStorage } from "@repo/backend/modules/server-pdf/storage";
import { buildApp } from "../src/app";
import { memorySender } from "../src/lib/email";
import { fakeStorage } from "../src/lib/storage";

/** A throwaway self-signed certificate made here; never a real DSC. */
function testPfx(password: string, cn: string, days = 365) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "0a1b2c";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000 * 2);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000 * days);
  const name = [
    { name: "commonName", value: cn },
    { name: "countryName", value: "IN" },
  ];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, {
    algorithm: "3des",
  });
  return {
    pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary"),
    cert,
  };
}

async function plainPdf(text: string) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText(text.slice(0, 80), {
    x: 40,
    y: 800,
    size: 10,
    font: await doc.embedFont(StandardFonts.Helvetica),
  });
  return Buffer.from(await doc.save());
}

/**
 * Check a signed PDF: the ByteRange covers the whole file except the
 * signature, the PKCS#7 messageDigest is the SHA-256 of those bytes, and the
 * RSA signature over the signed attributes verifies with the certificate.
 */
function assertSigned(pdf: Buffer, cert: forge.pki.Certificate) {
  const text = pdf.toString("latin1");
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(
    text,
  );
  assert.ok(range, "a ByteRange");
  const [a, b, c, d] = range.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  assert.equal(a, 0);
  assert.equal(c + d, pdf.length);
  assert.match(text, /\/SubFilter\s*\/adbe\.pkcs7\.detached/);
  const hex = text.slice(b + 1, c - 1);
  const asn = forge.asn1.fromDer(
    forge.util.createBuffer(Buffer.from(hex, "hex").toString("binary")),
    { parseAllBytes: false } as never,
  );
  assert.equal(
    forge.asn1.derToOid((asn.value as forge.asn1.Asn1[])[0]?.value as string),
    forge.pki.oids.signedData,
  );
  const signedData = (
    (asn.value as forge.asn1.Asn1[])[1]?.value as forge.asn1.Asn1[]
  )[0];
  const parts = signedData?.value as forge.asn1.Asn1[];
  const signerInfo = ((parts[parts.length - 1]?.value as forge.asn1.Asn1[])[0]
    ?.value ?? []) as forge.asn1.Asn1[];
  const attrs = signerInfo.find(
    (x) => x.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && x.type === 0,
  );
  assert.ok(attrs, "signed attributes");
  const digest = (attrs.value as forge.asn1.Asn1[])
    .map((attr) => attr.value as forge.asn1.Asn1[])
    .find(
      ([oid]) =>
        forge.asn1.derToOid(oid?.value as string) ===
        forge.pki.oids.messageDigest,
    )?.[1]?.value as forge.asn1.Asn1[] | undefined;
  const signedBytes = Buffer.concat([
    pdf.subarray(a, a + b),
    pdf.subarray(c, c + d),
  ]);
  assert.equal(
    Buffer.from(digest?.[0]?.value as string, "binary").toString("hex"),
    createHash("sha256").update(signedBytes).digest("hex"),
  );
  const set = forge.asn1.toDer(
    forge.asn1.create(
      forge.asn1.Class.UNIVERSAL,
      forge.asn1.Type.SET,
      true,
      attrs.value as forge.asn1.Asn1[],
    ),
  );
  const md = forge.md.sha256.create();
  md.update(set.getBytes());
  const signature = signerInfo[signerInfo.length - 1]?.value as string;
  assert.ok(
    (cert.publicKey as forge.pki.rsa.PublicKey).verify(
      md.digest().getBytes(),
      signature,
    ),
    "the signature verifies with the certificate",
  );
  // Any change to the signed bytes breaks the digest.
  const tampered = Buffer.from(signedBytes);
  tampered[100] = (tampered[100] ?? 0) ^ 1;
  assert.notEqual(
    createHash("sha256").update(tampered).digest("hex"),
    Buffer.from(digest?.[0]?.value as string, "binary").toString("hex"),
  );
}

test("dsc (T17): seal, read and sign with a throwaway certificate", async () => {
  const key = randomBytes(32);
  assert.deepEqual(dscKey(key.toString("base64")), key);
  assert.deepEqual(dscKey(key.toString("hex")), key);
  assert.throws(() => dscKey("short"));
  const { pfx, cert } = testPfx("pfx-pass", "Asha Sharma");
  const info = readPfx(pfx, "pfx-pass");
  assert.equal(info.subject, "Asha Sharma");
  assert.equal(info.serial, "0a1b2c");
  assert.throws(() => readPfx(pfx, "wrong"), /password is wrong/);
  assert.throws(() => readPfx(Buffer.from("not a pfx"), ""), /pfx/);
  const firm = randomUUID();
  const sealed = sealDsc(key, firm, { pfx, password: "pfx-pass" });
  assert.ok(!sealed.includes(pfx.toString("base64").slice(0, 40)));
  assert.equal(unsealDsc(key, firm, sealed).password, "pfx-pass");
  // Bound to the firm and the key.
  assert.throws(() => unsealDsc(key, randomUUID(), sealed));
  assert.throws(() => unsealDsc(randomBytes(32), firm, sealed));
  const signed = await signPdf(
    await plainPdf("Tax invoice"),
    { pfx, password: "pfx-pass" },
    "Asha Sharma",
  );
  assertSigned(signed, cert);
});

// Only the explicitly supplied disposable database; never .env.
test(
  "dsc (T17): owner uploads a certificate; the worker signs bill PDFs",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const databaseUrl = process.env.HISAAB_DATA_TEST_URL;
    assert.ok(databaseUrl);
    const url = new URL(databaseUrl);
    assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
    assert.match(url.pathname, /^\/hardening_data(_[a-z0-9]+)?$/);
    const { db, pool } = createDb(url.toString(), { workload: "maintenance" });
    const mail = memorySender();
    const secretKey = randomBytes(32).toString("base64");
    const app = await buildApp({
      db,
      email: mail.sender,
      storage: fakeStorage(),
      env: {
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        BETTER_AUTH_SECRET: "dsc-fixture-only-secret-not-for-real-users",
        BETTER_AUTH_URL: "http://localhost:3000",
        TRUSTED_ORIGINS: ["http://localhost:8081"],
        SENTRY_TRACES_SAMPLE_RATE: 0,
        DSC_SECRET_KEY: secretKey,
      },
    });
    const tag = randomUUID().slice(0, 8);
    const headers = {
      origin: "http://localhost:8081",
      [RECOVERY_EPOCH_HEADER]: DEVELOPMENT_RECOVERY_EPOCH,
    };
    try {
      async function account(suffix: string) {
        const email = `dsc-${tag}-${suffix}@example.invalid`;
        const signup = await app.inject({
          method: "POST",
          url: "/api/auth/sign-up/email",
          headers,
          payload: {
            name: `Dsc ${suffix}`,
            email,
            password: "Fixture-password-123!",
            phoneNumber: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
          },
        });
        assert.equal(signup.statusCode, 200, signup.body);
        const verify = await app.inject({
          method: "POST",
          url: "/api/auth/email-otp/verify-email",
          headers,
          payload: { email, otp: mail.lastCode(email) },
        });
        assert.equal(verify.statusCode, 200, verify.body);
        const cookies = verify.headers["set-cookie"];
        return {
          id: verify.json<{ user: { id: string } }>().user.id,
          cookie: (Array.isArray(cookies) ? cookies : [String(cookies)])
            .map((c) => c.split(";")[0])
            .join("; "),
        };
      }
      const owner = await account("owner");
      const accountant = await account("accountant");
      const viewer = await account("viewer");
      let firmId = "";
      type Method = "GET" | "POST" | "PUT" | "DELETE";
      const call = (
        who: { cookie: string },
        method: Method,
        path: string,
        payload?: object,
      ) =>
        app.inject({
          method,
          url: path,
          headers: {
            ...headers,
            cookie: who.cookie,
            ...(firmId ? { "x-firm-id": firmId } : {}),
            ...(method === "POST"
              ? { "idempotency-key": newRequestId(randomUUID()) }
              : {}),
          },
          payload,
        });
      const ok = async <T>(
        who: { cookie: string },
        method: Method,
        path: string,
        payload?: object,
      ) => {
        const reply = await call(who, method, path, payload);
        assert.ok(
          reply.statusCode < 300,
          `${path}: ${reply.statusCode} ${reply.body}`,
        );
        return reply.json<T>();
      };
      type List = {
        available: boolean;
        certificates: { id: string; subject: string; active: boolean }[];
      };

      firmId = (
        await ok<{ id: string }>(owner, "POST", "/v1/firms", {
          name: `Dsc ${tag}`,
          city: "Delhi",
          stateCode: "07",
          gstin: "07AAAAA0000A1Z4",
          gstRegistration: "regular",
        })
      ).id;
      await db.insert(schema.member).values([
        { organizationId: firmId, userId: viewer.id, role: "viewer" },
        { organizationId: firmId, userId: accountant.id, role: "accountant" },
      ]);

      const first = testPfx("one-pass", `Owner One ${tag}`);
      const second = testPfx("two-pass", `Owner Two ${tag}`, 10);
      const upload = (who: { cookie: string }, pfx: Buffer, password: string) =>
        call(who, "POST", "/v1/settings/dsc", {
          file: pfx.toString("base64"),
          password,
        });

      // Rights: the settings right reads; only the owner uploads.
      assert.equal(
        (await call(viewer, "GET", "/v1/settings/dsc")).statusCode,
        403,
      );
      const empty = await ok<List>(accountant, "GET", "/v1/settings/dsc");
      assert.deepEqual(empty, { available: true, certificates: [] });
      assert.equal(
        (await upload(accountant, first.pfx, "one-pass")).statusCode,
        403,
      );
      // Wrong password, not a file, an expired certificate.
      const wrong = await upload(owner, first.pfx, "nope");
      assert.equal(wrong.statusCode, 400, wrong.body);
      assert.equal(wrong.json().error.code, "DSC_INVALID");
      assert.equal(
        (await upload(owner, Buffer.from("hello"), "x")).statusCode,
        400,
      );
      const old = testPfx("old", "Old", -1);
      assert.equal(
        (await upload(owner, old.pfx, "old")).json().error.code,
        "DSC_EXPIRED",
      );

      const one = await upload(owner, first.pfx, "one-pass");
      assert.equal(one.statusCode, 200, one.body);
      for (const secret of [
        "one-pass",
        "sealed",
        first.pfx.toString("base64").slice(0, 30),
      ])
        assert.ok(!one.body.includes(secret), `reply leaked ${secret}`);
      const listed = one.json<List>().certificates;
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.subject, `Owner One ${tag}`);
      assert.equal(listed[0]?.active, true);
      const [row] = await db
        .select()
        .from(schema.dscCertificates)
        .where(eq(schema.dscCertificates.firmId, firmId));
      assert.ok(row);
      assert.ok(!row.sealed.includes("one-pass"));
      assert.ok(
        !row.sealed.includes(first.pfx.toString("base64").slice(0, 30)),
      );

      // A second certificate waits until switched on; then it alone is active.
      const two = await ok<List>(owner, "POST", "/v1/settings/dsc", {
        file: second.pfx.toString("base64"),
        password: "two-pass",
      });
      const secondId = two.certificates.find((c) => !c.active)?.id;
      assert.ok(secondId);
      const switched = await ok<List>(
        owner,
        "PUT",
        `/v1/settings/dsc/${secondId}/active`,
        { active: true },
      );
      assert.deepEqual(
        switched.certificates.filter((c) => c.active).map((c) => c.id),
        [secondId],
      );

      // ---- The worker signs the bill PDF with the active certificate ----
      const party = await ok<{ id: string }>(owner, "POST", "/v1/parties", {
        name: `Customer ${tag}`,
        type: "customer",
        phone: "",
        city: "Delhi",
        stateCode: "07",
        creditDays: 0,
        creditLimit: 0,
        openingBalance: 0,
      });
      const item = await ok<{ id: string }>(owner, "POST", "/v1/items", {
        name: `Service ${tag}`,
        code: "",
        hsn: "998314",
        group: "",
        taxType: "taxable",
        gstRate: 18,
        unit: "Nos",
        purchasePrice: 0,
        salePrice: 10000,
        mrp: 0,
        reorderLevel: 0,
        openingStock: 0,
        kind: "service",
      });
      const { fyStart } = await ok<{ fyStart: string }>(
        owner,
        "GET",
        "/v1/firms/current",
      );
      const bill = await ok<{ id: string }>(owner, "POST", "/v1/sales", {
        partyId: party.id,
        date: fyStart,
        lines: [{ itemId: item.id, qty: 1, rate: 10000, gstRate: 18 }],
        charges: [],
      });
      const files = new Map<string, Buffer>();
      const storage: PdfStorage = {
        exists: async (k) => files.has(k),
        put: async (k, bytes) => {
          files.set(k, bytes);
        },
        download: async () => ({ url: "", expiresAt: "" }),
        close: () => {},
      };
      let rendered = "";
      const render = async (html: string) => {
        rendered = html;
        return plainPdf("Rendered bill");
      };
      const job = {
        kind: "render-voucher" as const,
        firmId,
        voucherId: bill.id,
      };
      await assert.rejects(
        renderVoucherPdf({ db, storage, render }, job),
        /DSC_SECRET_KEY/,
      );
      const done = await renderVoucherPdf(
        { db, storage, render, dscKey: dscKey(secretKey) },
        job,
      );
      assert.match(
        rendered,
        new RegExp(`Digitally signed by Owner Two ${tag} on`),
      );
      const pdf = files.get(done.key);
      assert.ok(pdf);
      assertSigned(pdf, second.cert);

      // Switched off: PDFs are plain again (a different file).
      await ok(owner, "PUT", `/v1/settings/dsc/${secondId}/active`, {
        active: false,
      });
      const plain = await renderVoucherPdf({ db, storage, render }, job);
      assert.notEqual(plain.key, done.key);
      assert.ok(
        !files.get(plain.key)?.toString("latin1").includes("/ByteRange"),
      );

      // Removing deletes the sealed key for good.
      for (const c of switched.certificates)
        await ok(owner, "DELETE", `/v1/settings/dsc/${c.id}`);
      assert.equal(
        (
          await db
            .select()
            .from(schema.dscCertificates)
            .where(eq(schema.dscCertificates.firmId, firmId))
        ).length,
        0,
      );
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
