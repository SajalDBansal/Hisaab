import { randomUUID } from "node:crypto";
import { parse as parseCsv } from "csv-parse/sync";
import compress from "@fastify/compress";
import Fastify from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { createAuth } from "./auth/auth";
import type { Env } from "./config/env";
import type { Db } from "@repo/backend/db/client";
import type { JobQueueClient } from "@repo/backend/jobs/queues";
import type { EmailSender } from "./lib/email";
import { createErrorReporter } from "@repo/backend/lib/observability";
import { runWithOrigin } from "@repo/backend/lib/request-origin";
import { safeError } from "@repo/backend/lib/safe-error";
import type { RedisClient } from "@repo/backend/lib/redis";
import { fakeStorage, type FileStorage } from "./lib/storage";
import { accountRoutes } from "./modules/accounts/accounts.routes";
import { backupRoutes } from "./modules/backup/backup.routes";
import { firmRoutes } from "./modules/firms/firms.routes";
import { gstRoutes } from "./modules/gst/gst.routes";
import { documentRoutes } from "./modules/documents/documents.routes";
import { itemRoutes } from "./modules/masters/items.routes";
import { ledgerRoutes } from "./modules/masters/ledgers.routes";
import { notificationRoutes } from "./modules/notifications/notifications.routes";
import { reportRoutes } from "./modules/reports/reports.routes";
import { searchRoutes } from "./modules/search/search.routes";
import { syncRoutes } from "./modules/sync/sync.routes";
import { readRoutes } from "./modules/reads/reads.routes";
import { liveRoutes } from "./modules/live/live.routes";
import { publishLive } from "@repo/backend/lib/live";
import { voucherRoutes } from "./modules/vouchers/vouchers.routes";
import { partyRoutes } from "./modules/masters/parties.routes";
import { tradeRateRoutes } from "./modules/masters/tradeRates.routes";
import { listRoutes } from "./modules/lists/lists.routes";
import { replicaRoutes } from "./modules/replica/replica.routes";
import { meRoutes } from "./modules/me/me.routes";
import { registerAuth } from "./plugins/auth";
import { registerCacheHelpers } from "./plugins/cache";
import { registerBooksCache } from "./plugins/books-cache";
import { registerFirmContext } from "./plugins/firm";
import { systemRoutes, type ReadyCheck } from "./modules/system/system.routes";
import { registerErrorHandling } from "./plugins/errors";
import { registerJobs } from "./plugins/jobs";
import { registerObservability } from "./plugins/observability";
import { registerRateLimits } from "./plugins/rate-limit";
import { registerSecurity } from "./plugins/security";
import { registerSwagger } from "./plugins/swagger";
import { metricsText } from "./lib/metrics";
import { settingsRoutes } from "./modules/settings/settings.routes";
import { securityRoutes } from "./modules/settings/security.routes";
import { auditRoutes } from "./modules/settings/audit.routes";
import { customFieldRoutes } from "./modules/customFields/customFields.routes";
import { salespersonRoutes } from "./modules/catalog/salespersons.routes";
import { priceListRoutes } from "./modules/catalog/priceLists.routes";
import { roleRoutes } from "./modules/roles/roles.routes";
import { recurringRoutes } from "./modules/recurring/recurring.routes";
import { entryImportRoutes } from "./modules/entryImports/entryImports.routes";
import { bankStatementRoutes } from "./modules/bankStatements/bankStatements.routes";
import { bookControlRoutes } from "./modules/settings/bookControls";
import { openingAllocationRoutes } from "./modules/settings/openingAllocations";
import { yearEndRoutes } from "./modules/settings/yearEnd";
import { importRoutes } from "./modules/imports/imports.routes";
import { loanRoutes } from "./modules/loans/loans.routes";
import { inventoryRoutes } from "./modules/inventory/inventory.routes";
import { godownRoutes } from "./modules/inventory/godowns.routes";
import { payrollRoutes } from "./modules/payroll/payroll.routes";
import { manufacturingRoutes } from "./modules/inventory/manufacturing.routes";
import { jobWorkRoutes } from "./modules/inventory/jobWork.routes";
import { settlementRoutes } from "./modules/settlements/settlements.routes";
import { associateRoutes } from "./modules/associates/associates.routes";
import { orderFulfillmentRoutes } from "./modules/order-fulfillment/orderFulfillment.routes";
import { orderFulfillmentHooks } from "./modules/order-fulfillment/orderFulfillment.hooks";
import { operationRoutes } from "./modules/operations/operations.routes";
import { recoveryOperationsRoutes } from "./modules/recovery-operations/recovery-operations.routes";
import { cashForecastRoutes } from "./modules/reports/cashForecast";
import { reminderRoutes } from "./modules/reminders/reminders.routes";
import { aiRoutes } from "./modules/ai/ai.routes";
import type { BillReader } from "./modules/ai/billReader";
import { mailRoutes } from "./modules/mail/mail.routes";
import { mailKey } from "@repo/backend/modules/mail/secret";
import {
  smtpTransport,
  type MailTransport,
} from "@repo/backend/modules/mail/transport";
import { portalRoutes } from "./modules/portal/portal.routes";
import { dscRoutes } from "./modules/settings/dsc.routes";
import { dscKey } from "@repo/backend/modules/dsc/dsc";
import type { PdfStorage } from "@repo/backend/modules/server-pdf/storage";
import { recoveryEpoch, registerRecoveryEpoch } from "./plugins/recovery";

export type BuildAppOptions = {
  env: Pick<
    Env,
    | "NODE_ENV"
    | "LOG_LEVEL"
    | "BETTER_AUTH_SECRET"
    | "BETTER_AUTH_URL"
    | "TRUSTED_ORIGINS"
    | "SENTRY_DSN"
    | "SENTRY_ENVIRONMENT"
    | "SENTRY_RELEASE"
    | "SENTRY_TRACES_SAMPLE_RATE"
  > &
    Partial<
      Pick<
        Env,
        | "TRUSTED_PROXY_CIDRS"
        | "DOCUMENT_STORAGE_MAX_BYTES"
        | "DOCUMENT_STORAGE_MAX_FILES"
        | "LIVE_TICKET_SECRET"
        | "LIVE_PUBLIC_URL"
        | "APP_MODE"
        | "RECOVERY_EPOCH"
        | "MAIL_SECRET_KEY"
        | "PORTAL_PUBLIC_URL"
        | "DSC_SECRET_KEY"
      >
    >;
  db: Db;
  /** Sends the 6-digit codes: Resend in production, the log or memory in development and tests. */
  email: EmailSender;
  redis?: RedisClient;
  jobs?: JobQueueClient;
  storage?: FileStorage;
  pdfStorage?: PdfStorage;
  /** Firms' own mailboxes (doc 37, T14). Tests pass memoryTransport(); never a real server. */
  mailTransport?: MailTransport;
  /** Database and Redis checks are added here from step 2 on. */
  readyChecks?: ReadyCheck[];
  /** AI bill scanning (doc 37, T69): Claude when ANTHROPIC_API_KEY is set, a fake in tests. */
  billReader?: BillReader;
};

/** Builds the app without starting it, so tests can call it with `app.inject()`. */
export async function buildApp({
  env,
  db,
  email,
  redis,
  jobs,
  storage = fakeStorage(),
  pdfStorage,
  mailTransport,
  readyChecks = [],
  billReader,
}: BuildAppOptions) {
  const app = Fastify({
    trustProxy: env.TRUSTED_PROXY_CIDRS?.length
      ? env.TRUSTED_PROXY_CIDRS
      : false,
    logger: {
      level: env.LOG_LEVEL,
      serializers: { err: safeError },
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers['set-cookie']",
        "res.headers['set-cookie']",
      ],
      // Readable lines while developing, JSON lines in production
      ...(env.NODE_ENV === "development"
        ? { transport: { target: "pino-pretty" } }
        : {}),
    },
    // Reuse the caller's id if it sends one, so one request can be followed end to end
    requestIdHeader: "x-request-id",
    genReqId: () => randomUUID(),
    // A stalled connection should not hold a server slot forever
    connectionTimeout: 30_000,
    bodyLimit: 1_048_576,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
  });
  // The edit log records each change's IP address and device (doc 37, T55).
  // req.ip honours TRUSTED_PROXY_CIDRS; authentication adds the device.
  app.addHook("onRequest", (req, _reply, done) => {
    runWithOrigin({ ipAddress: req.ip || null, device: null }, done);
  });

  registerErrorHandling(app);
  registerRecoveryEpoch(
    app,
    recoveryEpoch(env.RECOVERY_EPOCH, env.NODE_ENV === "production"),
  );
  await registerSecurity(app, env);
  await app.register(compress, { global: true, threshold: 1024 });
  await registerRateLimits(app, redis);
  const reporter = createErrorReporter(app.log, {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    service: "api",
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  });
  registerObservability(app, reporter);
  // Recovery is a separate surface: no sessions, business routes, queues or storage writes.
  if (env.APP_MODE === "recovery") {
    await app.register(systemRoutes, { readyChecks });
    await app.register(recoveryOperationsRoutes, { db, prefix: "/v1" });
    return app;
  }
  registerJobs(app, jobs);
  app.addHook("onClose", async () => pdfStorage?.close());
  registerCacheHelpers(app, redis, (event) => publishLive(db, event));
  registerBooksCache(app);
  if (env.NODE_ENV !== "production") {
    await registerSwagger(app);
    // No login on this page, so it never opens on a public server.
    app.get("/metrics", async (_req, reply) =>
      reply.type("text/plain; version=0.0.4").send(metricsText()),
    );
  }
  const auth = createAuth({ env, db, email, log: app.log });
  await registerAuth(app, auth, db);

  registerFirmContext(app, db);

  await app.register(systemRoutes, { readyChecks });
  await app.register(meRoutes, { db, auth, email, prefix: "/v1" });
  await app.register(firmRoutes, { db, auth, prefix: "/v1" });
  await app.register(partyRoutes, { db, prefix: "/v1" });
  await app.register(itemRoutes, { db, prefix: "/v1" });
  await app.register(tradeRateRoutes, { db, prefix: "/v1" });
  await app.register(listRoutes, { db, prefix: "/v1" });
  await app.register(replicaRoutes, { db, prefix: "/v1" });
  await app.register(ledgerRoutes, { db, prefix: "/v1" });
  await app.register(voucherRoutes, { db, pdfStorage, prefix: "/v1" });
  await app.register(accountRoutes, { db, prefix: "/v1" });
  await app.register(reportRoutes, { db, prefix: "/v1" });
  await app.register(gstRoutes, { db, prefix: "/v1" });
  await app.register(settingsRoutes, { db, prefix: "/v1" });
  await app.register(securityRoutes, { db, prefix: "/v1" });
  await app.register(dscRoutes, {
    db,
    key: env.DSC_SECRET_KEY ? dscKey(env.DSC_SECRET_KEY) : undefined,
    prefix: "/v1",
  });
  await app.register(auditRoutes, { db, prefix: "/v1" });
  await app.register(customFieldRoutes, { db, prefix: "/v1" });
  await app.register(salespersonRoutes, { db, prefix: "/v1" });
  await app.register(priceListRoutes, { db, prefix: "/v1" });
  await app.register(roleRoutes, { db, prefix: "/v1" });
  await app.register(recurringRoutes, { db, prefix: "/v1" });
  await app.register(entryImportRoutes, { db, prefix: "/v1" });
  await app.register(bankStatementRoutes, { db, prefix: "/v1" });
  await app.register(bookControlRoutes, { db, prefix: "/v1" });
  await app.register(openingAllocationRoutes, { db, prefix: "/v1" });
  await app.register(yearEndRoutes, { db, prefix: "/v1" });
  await app.register(importRoutes, {
    db,
    parseCsv,
    previewSecret: env.BETTER_AUTH_SECRET,
    prefix: "/v1",
  });
  await app.register(loanRoutes, { db, prefix: "/v1" });
  await app.register(inventoryRoutes, { db, prefix: "/v1" });
  await app.register(godownRoutes, { db, prefix: "/v1" });
  await app.register(payrollRoutes, { db, prefix: "/v1" });
  await app.register(manufacturingRoutes, { db, prefix: "/v1" });
  await app.register(jobWorkRoutes, { db, prefix: "/v1" });
  await app.register(settlementRoutes, { db, prefix: "/v1" });
  await app.register(associateRoutes, { db, prefix: "/v1" });
  await app.register(orderFulfillmentRoutes, {
    db,
    hooks: orderFulfillmentHooks,
    prefix: "/v1",
  });
  await app.register(operationRoutes, { db, prefix: "/v1" });
  await app.register(cashForecastRoutes, { db, prefix: "/v1" });
  await app.register(backupRoutes, { db, prefix: "/v1" });
  await app.register(reminderRoutes, { db, prefix: "/v1" });
  await app.register(aiRoutes, { db, billReader, prefix: "/v1" });
  await app.register(mailRoutes, {
    db,
    key: mailKey(env.MAIL_SECRET_KEY),
    // Mail servers on this machine or a private network only while developing.
    allowInternal: env.NODE_ENV !== "production",
    transport:
      mailTransport ??
      smtpTransport({ allowInternal: env.NODE_ENV !== "production" }),
    prefix: "/v1",
  });
  // Customer/vendor portal (doc 37, T15): its public pages sit outside /v1.
  await app.register(portalRoutes, {
    db,
    pdfStorage,
    secret: env.BETTER_AUTH_SECRET,
    publicUrl: env.PORTAL_PUBLIC_URL || `${env.BETTER_AUTH_URL}/portal`,
  });
  await app.register(documentRoutes, {
    db,
    storage,
    prefix: "/v1",
    limits: {
      maxBytes: env.DOCUMENT_STORAGE_MAX_BYTES,
      maxFiles: env.DOCUMENT_STORAGE_MAX_FILES,
    },
  });
  await app.register(searchRoutes, { db, prefix: "/v1" });
  await app.register(notificationRoutes, { db, prefix: "/v1" });
  await app.register(syncRoutes, { db, prefix: "/v1" });
  await app.register(readRoutes, { prefix: "/v1" });
  await app.register(liveRoutes, {
    db,
    redis,
    live:
      env.LIVE_TICKET_SECRET && env.LIVE_PUBLIC_URL
        ? { secret: env.LIVE_TICKET_SECRET, url: env.LIVE_PUBLIC_URL }
        : undefined,
    prefix: "/v1",
  });

  return app;
}
