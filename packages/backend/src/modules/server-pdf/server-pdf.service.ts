import { createHash } from "node:crypto";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import type { Db } from "../../db/client";
import type { JobQueueClient, PdfJob } from "../../jobs/queues";
import { printVoucher } from "../vouchers/print";
import type { PdfStorage } from "./storage";
import { activeDsc, signPdf, stampHtml, unsealDsc } from "../dsc/dsc";

const Template = z.enum(["classic", "modern", "compact", "compact-58"]);
export type PdfInput = {
  firmId: string;
  voucherId: string;
  template?: z.infer<typeof Template>;
};

export const PdfResponse = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    fileName: z.string(),
    url: z.string(),
    expiresAt: z.string(),
  }),
  z.object({
    status: z.enum(["queued", "processing", "failed"]),
    jobId: z.string(),
  }),
]);
/** `roll`: the thermal roll width for compact layouts; none = A4. */
export type PdfRenderer = (
  html: string,
  roll?: "80mm" | "58mm",
) => Promise<Buffer>;

async function artifact(db: Db, input: PdfInput) {
  const printable = await printVoucher(
    db,
    input.firmId,
    input.voucherId,
    input.template,
  );
  // A firm's DSC (doc 37, T17) makes a different, signed file; unsigned keys are unchanged.
  const dsc = await activeDsc(db, input.firmId);
  const revision = createHash("sha256")
    .update(
      JSON.stringify(
        dsc
          ? [1, printable.html, printable.fileName, dsc.fingerprint]
          : [1, printable.html, printable.fileName],
      ),
    )
    .digest("hex");
  return {
    ...printable,
    dsc,
    revision,
    key: `firms/${input.firmId}/generated-pdfs/${input.voucherId}/${revision}.pdf`,
  };
}

// Call only after the route's membership and voucher-read permission checks.
export async function requestVoucherPdf(
  ctx: { db: Db; jobs: JobQueueClient; storage: PdfStorage },
  input: PdfInput,
  options: { retryFailed?: boolean } = {},
): Promise<z.infer<typeof PdfResponse>> {
  const current = await artifact(ctx.db, input);
  if (await ctx.storage.exists(current.key))
    return {
      status: "ready",
      fileName: current.fileName,
      ...(await ctx.storage.download(current.key, current.fileName)),
    };

  const jobId = await ctx.jobs.add(
    "pdf",
    {
      kind: "render-voucher",
      ...input,
      revision: current.revision,
    },
    { ...options, retryCompleted: true },
  );
  const job = await ctx.jobs.get("pdf", jobId);
  return {
    jobId,
    status:
      job?.state === "failed"
        ? "failed"
        : job?.state === "active"
          ? "processing"
          : "queued",
  };
}

export async function renderVoucherPdf(
  ctx: {
    db: Db;
    storage: PdfStorage;
    render: PdfRenderer;
    /** DSC_SECRET_KEY, to open the firm's sealed certificate (doc 37, T17). */
    dscKey?: Buffer;
  },
  job: PdfJob,
) {
  const template = Template.optional().safeParse(job.template);
  if (!template.success)
    throw new UnrecoverableError("Unknown invoice template.");
  const current = await artifact(ctx.db, { ...job, template: template.data });
  if (job.revision && job.revision !== current.revision)
    throw new UnrecoverableError(
      "The voucher changed. Request its current PDF.",
    );
  if (!(await ctx.storage.exists(current.key))) {
    const roll =
      /<meta name="hisaab-roll" content="(80mm|58mm)"/.exec(
        current.html,
      )?.[1] ?? (/width=340/.test(current.html) ? "80mm" : undefined);
    const { dsc } = current;
    if (dsc && !ctx.dscKey)
      throw new UnrecoverableError(
        "This firm signs its PDFs, but DSC_SECRET_KEY is not set on the worker.",
      );
    const pdf = await ctx.render(
      dsc ? stampHtml(current.html, dsc.subject, new Date()) : current.html,
      roll as "80mm" | "58mm" | undefined,
    );
    await ctx.storage.put(
      current.key,
      dsc && ctx.dscKey
        ? await signPdf(
            pdf,
            unsealDsc(ctx.dscKey, job.firmId, dsc.sealed),
            dsc.subject,
          )
        : pdf,
    );
  }
  // Never persist a short-lived signed URL in Redis; each read signs a fresh URL.
  return {
    key: current.key,
    revision: current.revision,
    fileName: current.fileName,
  };
}
