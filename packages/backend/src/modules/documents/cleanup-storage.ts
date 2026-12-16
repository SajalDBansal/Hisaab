import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { AppError } from "../../lib/app-error";
import type { StorageConfig } from "../../lib/storage-contracts";
import type { FirmFileStorage } from "../account-deletion/account-deletion";

export interface DocumentCleanupStorage {
  removeObject(key: string, signal?: AbortSignal): Promise<void>;
}

// Object deletion needs no image libraries and runs only in the separate worker.
export function createDocumentCleanupStorage(env: StorageConfig) {
  const bucket = env.R2_BUCKET || env.S3_BUCKET;
  const client = new S3Client({
    maxAttempts: 3,
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 30_000,
      socketTimeout: 30_000,
      throwOnRequestTimeout: true,
    },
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
  const requireBucket = () => {
    if (!bucket)
      throw new AppError(
        "STORAGE_UNAVAILABLE",
        "Document storage is not configured.",
        503,
      );
    return bucket;
  };
  const removeObject = async (key: string, signal?: AbortSignal) => {
    await client.send(
      new DeleteObjectCommand({ Bucket: requireBucket(), Key: key }),
      { abortSignal: signal },
    );
  };
  return {
    removeObject,
    async removeFirmFiles(firmId: string, signal?: AbortSignal) {
      for (const Prefix of [`firms/${firmId}/`, `pending/firms/${firmId}/`])
        // Each round lists what is still there, so deleting never skips a page.
        for (;;) {
          const page = await client.send(
            new ListObjectsV2Command({ Bucket: requireBucket(), Prefix }),
            { abortSignal: signal },
          );
          const keys = (page.Contents ?? []).flatMap((o) => o.Key ?? []);
          if (!keys.length) break;
          for (const key of keys) await removeObject(key, signal);
        }
    },
    close() {
      client.destroy();
    },
  } satisfies DocumentCleanupStorage & FirmFileStorage & { close(): void };
}
