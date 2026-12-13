-- Cheque layout per bank account, in mm (doc 37, T46).
ALTER TABLE "ledgers" ADD COLUMN "cheque_layout" jsonb;
