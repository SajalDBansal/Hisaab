import { buildApp } from "./app";
import { readEnv } from "./config/env";
import { createDb, createReadinessPool } from "@repo/backend/db/client";
import { createBullJobs } from "@repo/backend/jobs/queues";
import { logSender, resendSender } from "./lib/email";
import {
  createErrorReporter,
  installProcessErrorHandlers,
} from "@repo/backend/lib/observability";
import { createQueueRedis, createRedis } from "@repo/backend/lib/redis";
import { createS3Storage } from "./lib/storage";
import { anthropicBillReader } from "./modules/ai/billReader";
import { createPdfStorage } from "@repo/backend/modules/server-pdf/storage";

const env = readEnv();
const { db, pool } = createDb(env.DATABASE_URL);
const readinessPool = createReadinessPool(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL);
// Start the real limiter/cache connection before the first authenticated request.
redis.on("error", () => undefined);
void redis.connect().catch(() => undefined);
// Probe deadlines must not affect cache commands or BullMQ connections.
const readinessRedis = redis.duplicate({
  lazyConnect: false,
  commandTimeout: 1_000,
  socketTimeout: 1_000,
});
// Failed probes are logged by systemRoutes without connection details.
readinessRedis.on("error", () => undefined);
const recovery = env.APP_MODE === "recovery";
const noRecoveryEmail = async () => {
  throw new Error("Email is disabled during isolated recovery.");
};
const jobRedis = recovery ? undefined : createQueueRedis(env.REDIS_URL);
const jobs = jobRedis ? createBullJobs(jobRedis) : undefined;
const storage = recovery
  ? undefined
  : createS3Storage({
      bucket: env.R2_BUCKET || env.S3_BUCKET,
      region: env.R2_BUCKET ? "auto" : env.AWS_REGION,
      endpoint: env.R2_BUCKET
        ? env.R2_ENDPOINT ||
          `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
        : undefined,
      credentials:
        env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY
          ? {
              accessKeyId: env.R2_ACCESS_KEY_ID,
              secretAccessKey: env.R2_SECRET_ACCESS_KEY,
            }
          : undefined,
    });

const app = await buildApp({
  env,
  db,
  redis,
  jobs,
  storage,
  pdfStorage: recovery ? undefined : createPdfStorage(env),
  billReader:
    !recovery && env.ANTHROPIC_API_KEY
      ? anthropicBillReader(env.ANTHROPIC_API_KEY)
      : undefined,
  email: recovery
    ? {
        sendCode: noRecoveryEmail,
        sendInvite: noRecoveryEmail,
        sendDeletionNotice: noRecoveryEmail,
      }
    : env.RESEND_API_KEY
      ? resendSender(env.RESEND_API_KEY, env.EMAIL_FROM)
      : logSender((message) => app.log.warn(message)),
  readyChecks: [
    {
      name: "database",
      // Pool.query destroys failed clients inside the query callback, before
      // pg clears its active query after a read timeout. Keep that cleanup order.
      run: async () => void (await readinessPool.query("select 1")),
    },
    {
      name: "redis",
      run: async () => {
        if (redis.status !== "ready")
          throw new Error("The application Redis connection is not ready");
        await readinessRedis.ping();
      },
    },
  ],
});
// Idle socket failures must not crash the server or include connection secrets.
pool.on("error", () => {
  app.log.warn({ check: "database" }, "Application database connection failed");
});
readinessPool.on("error", () => {
  app.log.warn({ check: "database" }, "Readiness connection failed");
});
app.addHook("onClose", async () => {
  readinessRedis.disconnect();
  await readinessPool.end();
});

installProcessErrorHandlers(
  app.log,
  "api",
  createErrorReporter(app.log, {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    service: "api",
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  }),
);

// Stop taking new requests, let running ones finish, then exit.
async function shutDown(signal: string) {
  app.log.info({ signal }, "Shutting down");
  try {
    await app.close();
    redis.disconnect();
    jobRedis?.disconnect();
    await pool.end();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, "Shutdown failed");
    process.exit(1);
  }
}
process.on("SIGTERM", () => void shutDown("SIGTERM"));
process.on("SIGINT", () => void shutDown("SIGINT"));

await app.listen({ host: env.HOST, port: env.PORT });
