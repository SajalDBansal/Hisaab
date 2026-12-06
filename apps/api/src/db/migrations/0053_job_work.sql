-- Job work (doc 37, T41): orders and material entries on vouchers (inventory only, no postings).
ALTER TABLE "vouchers" ADD COLUMN "job_work" jsonb;