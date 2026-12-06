import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  FirmExportFile,
  FIRM_EXPORT_VERSION,
  LegacyFirmExportFileV2,
  LegacyFirmExportFileV3,
  LegacyFirmExportFileV4,
  MAX_FIRM_EXPORT_BYTES,
  MAX_FIRM_EXPORT_ROWS,
  type FirmExportData,
  type FirmExportPayload,
} from "@repo/contracts";
import { ExtendedBackupData } from "@repo/contracts/src/backupExtensions";
import { AppError } from "@repo/backend/lib/app-error";
import { validateExtendedLinks } from "./backup.links";

const invalid = (
  message = "This export is damaged or uses an unsupported format.",
) => new AppError("INVALID_BACKUP", message, 400);

// A checksum detects accidental corruption, not authorship or authenticity.
export function exportDigest(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function checkJsonDepth(value: unknown) {
  const pending = [{ value, depth: 0 }];
  while (pending.length) {
    const current = pending.pop();
    if (!current) break;
    if (current.depth > 30) throw invalid();
    if (!current.value || typeof current.value !== "object") continue;
    for (const [key, child] of Object.entries(current.value)) {
      if (["__proto__", "prototype", "constructor"].includes(key))
        throw invalid();
      pending.push({ value: child, depth: current.depth + 1 });
    }
  }
}

// Pre-F04 exports omit this nullable column. Verify their original checksum and exact
// schema before filling it; historical notes keep their issued calculations.
function upgradeReturnAmounts(input: unknown): unknown {
  const lines = (
    input as { payload?: { data?: { voucherLines?: unknown } } } | null
  )?.payload?.data?.voucherLines;
  if (
    !Array.isArray(lines) ||
    !lines.some(
      (line) => line && typeof line === "object" && !("returnAmounts" in line),
    )
  )
    return input;
  for (const schema of [
    FirmExportFile,
    LegacyFirmExportFileV4,
    LegacyFirmExportFileV3,
    LegacyFirmExportFileV2,
  ]) {
    const result = schema.safeParse(input);
    if (!result.success) continue;
    const original = input as typeof result.data;
    const payload = {
      ...original.payload,
      data: {
        ...original.payload.data,
        voucherLines: original.payload.data.voucherLines.map((line) => ({
          ...line,
          returnAmounts: line.returnAmounts ?? null,
        })),
      },
    };
    if (
      !isDeepStrictEqual({ ...original, payload }, result.data) ||
      exportDigest(original.payload) !== result.data.integrity.digest
    )
      throw invalid("The legacy export checksum or schema does not match.");
    return {
      ...original,
      payload,
      integrity: { algorithm: "sha256", digest: exportDigest(payload) },
    };
  }
  return input;
}

export function readExport(text: string) {
  if (Buffer.byteLength(text, "utf8") > MAX_FIRM_EXPORT_BYTES)
    throw new AppError(
      "EXPORT_TOO_LARGE",
      "Choose an export smaller than 10 MiB.",
      413,
    );
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw invalid("Choose a valid Hisaab JSON export.");
  }
  checkJsonDepth(input);
  input = upgradeVersionFour(
    upgradeVersionThree(upgradeVersionTwo(upgradeReturnAmounts(input))),
  );
  const parsed = FirmExportFile.safeParse(input);
  if (!parsed.success || !isDeepStrictEqual(input, parsed.data))
    throw invalid();
  // Unknown nested fields must fail, not disappear from historical snapshots.
  const raw = input as FirmExportFile;
  if (exportDigest(raw.payload) !== parsed.data.integrity.digest)
    throw invalid(
      "The export checksum does not match. Choose the original, unchanged file.",
    );
  validateExportLinks(parsed.data.payload);
  return parsed.data;
}

function upgradeVersionTwo(input: unknown): unknown {
  const result = LegacyFirmExportFileV2.safeParse(input);
  if (!result.success) return input;
  const original = input as typeof result.data;
  if (
    !isDeepStrictEqual(input, result.data) ||
    exportDigest(original.payload) !== result.data.integrity.digest
  )
    throw invalid("The legacy export checksum or schema does not match.");
  const data = result.data.payload.data;
  const payload = {
    ...result.data.payload,
    version: 3,
    data: {
      ...data,
      parties: data.parties.map((r) => ({ ...r, openingGstBalance: null })),
      ledgers: data.ledgers.map((r) => ({ ...r, openingGstBalance: null })),
      accounts: data.accounts.map((r) => ({ ...r, openingGstBalance: null })),
      openingAccounts: data.openingAccounts.map((r) => ({
        ...r,
        openingGstAmount: null,
      })),
      loans: [],
      loanRepaymentReferences: [],
      loanEvents: [],
      masterImportBatches: [],
    },
  };
  return {
    payload,
    integrity: { algorithm: "sha256", digest: exportDigest(payload) },
  };
}

function upgradeVersionThree(input: unknown): unknown {
  const result = LegacyFirmExportFileV3.safeParse(input);
  if (!result.success) return input;
  const original = input as typeof result.data;
  if (
    !isDeepStrictEqual(input, result.data) ||
    exportDigest(original.payload) !== result.data.integrity.digest
  )
    throw invalid("The legacy export checksum or schema does not match.");
  const data = result.data.payload.data;
  const payload = {
    ...result.data.payload,
    version: 4,
    data: {
      ...data,
      ...Object.fromEntries(
        Object.keys(ExtendedBackupData).map((name) => [name, []]),
      ),
      items: data.items.map((row) => ({ ...row, openingLots: null })),
      vouchers: data.vouchers.map((row) => ({
        ...row,
        inventoryAdjustment: null,
        delivery: null,
        commission: null,
      })),
      allocations: data.allocations.map((row) => ({
        ...row,
        openingBillId: null,
      })),
    },
  };
  return {
    payload,
    integrity: { algorithm: "sha256", digest: exportDigest(payload) },
  };
}

// Version 4 files predate numbering rules (every type used the default format)
// the edit log's IP address and device (unknown for those changes) and custom fields.
function upgradeVersionFour(input: unknown): unknown {
  const result = LegacyFirmExportFileV4.safeParse(input);
  if (!result.success) return input;
  const original = input as typeof result.data;
  // Files upgraded from v2/v3 above carry a fresh digest, so this check holds for them too.
  if (
    !isDeepStrictEqual(input, result.data) ||
    exportDigest(original.payload) !== result.data.integrity.digest
  )
    throw invalid("The legacy export checksum or schema does not match.");
  const data = result.data.payload.data;
  const payload = {
    ...result.data.payload,
    version: FIRM_EXPORT_VERSION,
    data: {
      ...data,
      invoiceSettings: { ...data.invoiceSettings, numbering: {} },
      auditLog: data.auditLog.map((row) => ({
        ...row,
        ipAddress: null,
        device: null,
      })),
      parties: data.parties.map((row) => ({ ...row, customFields: null })),
      items: data.items.map((row) => ({ ...row, customFields: null })),
      vouchers: data.vouchers.map((row) => ({ ...row, customFields: null })),
      customFields: [],
      firmBranding: null,
      salesControls: null,
      firmFeatures: null,
      firmTaxSections: null,
      firmSecurity: null,
      customRoles: [],
    },
  };
  return {
    payload,
    integrity: { algorithm: "sha256", digest: exportDigest(payload) },
  };
}

function ids(rows: { id: string }[]) {
  const values = new Set(rows.map((row) => row.id));
  if (values.size !== rows.length)
    throw invalid("The export contains duplicate record IDs.");
  return values;
}

function reference(value: string | null, available: Set<string>) {
  if (value && !available.has(value))
    throw invalid("The export contains a broken or cross-firm reference.");
}

function accountReference(
  value: string,
  data: { parties: Set<string>; ledgers: Set<string>; accounts: Set<string> },
) {
  const [kind, id] = value.split(":");
  const target =
    kind === "party"
      ? data.parties
      : kind === "ledger"
        ? data.ledgers
        : kind === "account"
          ? data.accounts
          : null;
  if (target) {
    if (value !== `${kind}:${id}`)
      throw invalid("The export contains an invalid account reference.");
    reference(id || "missing", target);
  }
}

// A file is data only: object keys must belong to the document and firm they describe.
export function attachmentManifest(data: FirmExportData) {
  return {
    coverage: "metadata-only" as const,
    binariesIncluded: false as const,
    offsiteRecoveryVerified: false as const,
    objects: data.documents.map((document) => {
      const prefix = `firms/${data.organization.id}/documents/${document.id}`;
      const key = document.s3Key;
      if (
        key &&
        !["", ".jpg", ".png", ".pdf", ".heic", ".heif"].some(
          (ext) => key === prefix + ext,
        )
      )
        throw invalid(
          "An attachment key does not belong to its firm and document.",
        );
      if (
        document.thumbnailKey &&
        (!key || document.thumbnailKey !== `${key}.thumb.jpg`)
      )
        throw invalid("An attachment thumbnail key is not valid.");
      if (document.readyAt && !key)
        throw invalid("A ready attachment is missing its object reference.");
      return {
        documentId: document.id,
        state: document.deletedAt
          ? ("deleted" as const)
          : document.readyAt
            ? ("ready" as const)
            : ("pending" as const),
        originalKey: key,
        thumbnailKey: document.thumbnailKey,
        sizeBytes: document.sizeBytes,
        contentType: document.contentType,
        availability: "not-checked" as const,
      };
    }),
  };
}

export function validateExportLinks(payload: FirmExportPayload) {
  const { data, sourceFirmId } = payload;
  if (data.organization.id !== sourceFirmId) throw invalid();
  let count = 1;
  for (const [name, value] of Object.entries(data)) {
    if (name === "organization" || value === null) continue;
    const rows = Array.isArray(value) ? value : [value];
    count += rows.length;
    for (const row of rows)
      if (!("firmId" in row) || row.firmId !== sourceFirmId)
        throw invalid("An export can contain only one firm's books.");
  }
  if (count > MAX_FIRM_EXPORT_ROWS)
    throw invalid("The export exceeds the record limit.");
  const parties = ids(data.parties),
    items = ids(data.items),
    ledgers = ids(data.ledgers);
  const accounts = ids(data.accounts),
    vouchers = ids(data.vouchers);
  const loans = ids(data.loans);
  const salespersons = ids(data.salespersons ?? []);
  const priceLists = ids(data.priceLists ?? []);
  // Godowns (doc 37, T32): lines, transfers, counts and item minimums point at them.
  const godowns = ids(data.godowns ?? []);
  const godown = (id: string | null | undefined) =>
    reference(id && id !== "main" ? id : null, godowns);
  for (const item of data.items)
    for (const key of Object.keys(item.godownLevels ?? {})) godown(key);
  for (const line of data.voucherLines) godown(line.godownId);
  // Bills of materials and production (doc 37, T40) name items.
  const boms = ids(data.boms ?? []);
  for (const bom of data.boms ?? [])
    for (const id of [bom.itemId, ...bom.components.map((c) => c.itemId)])
      reference(id, items);
  for (const voucher of data.vouchers) {
    // Job work (doc 37, T41): the party, its order and the items.
    const jw = voucher.jobWork;
    if (jw) {
      reference(jw.partyId, parties);
      reference(jw.orderId ?? null, vouchers);
      for (const line of [...jw.lines, ...(jw.output ?? [])])
        reference(line.itemId, items);
    }
    reference(voucher.stockTransfer?.fromJobWorkerId ?? null, parties);
    reference(voucher.stockTransfer?.toJobWorkerId ?? null, parties);
    const made = voucher.production;
    if (made) {
      reference(made.jobWorkerId ?? null, parties);
      godown(made.godownId);
      reference(made.bomId ?? null, boms);
      for (const id of [made.itemId, ...made.components.map((c) => c.itemId)])
        reference(id, items);
    }
    godown(voucher.inventoryAdjustment?.godownId);
    const transfer = voucher.stockTransfer;
    if (!transfer) continue;
    godown(transfer.fromGodownId);
    godown(transfer.toGodownId);
    for (const line of transfer.lines) reference(line.itemId, items);
  }
  // Payroll (doc 37, T48): runs point at employees, their journals, cash/bank and accounts.
  const employees = ids(data.employees ?? []);
  const payrollAccount = (key?: string) => {
    if (key?.startsWith("account:"))
      reference(key.slice(8), ids(data.accounts));
  };
  for (const employee of data.employees ?? [])
    for (const d of employee.deductions) payrollAccount(d.account);
  for (const run of data.payrollRuns ?? []) {
    reference(run.journalId, ids(data.vouchers));
    for (const line of run.lines) {
      reference(line.employeeId, employees);
      for (const d of line.deductions) payrollAccount(d.account);
    }
    for (const payment of run.payments) {
      reference(payment.journalId, ids(data.vouchers));
      reference(payment.ledgerId, ids(data.ledgers));
      for (const l of payment.lines) reference(l.employeeId, employees);
    }
  }
  for (const party of data.parties)
    reference(party.priceListId ?? null, priceLists);
  for (const item of data.items) reference(item.parentId ?? null, items);
  for (const list of data.priceLists ?? [])
    for (const rate of list.rates) reference(rate.itemId, items);
  validateExtendedLinks(data);
  const openingLots = new Set(
    data.items.flatMap((item) => (item.openingLots ?? []).map((lot) => lot.id)),
  );
  const importTargets = {
    items,
    customers: parties,
    suppliers: parties,
    "opening-balances": ids(data.importedOpeningBalances),
    "open-bills": ids(data.openingBills),
    "opening-stock": openingLots,
  };
  for (const row of data.loans) reference(row.accountId, accounts);
  for (const row of data.loanRepaymentReferences) {
    reference(row.loanId, loans);
    reference(row.voucherId, vouchers);
  }
  for (const row of data.loanEvents) reference(row.loanId, loans);
  for (const row of data.masterImportBatches) {
    if (
      row.result.batchId !== row.id ||
      row.result.kind !== row.kind ||
      row.appliedAt !== row.result.appliedAt ||
      row.result.createdCount !== row.result.createdIds.length
    )
      throw invalid("An import receipt does not match its result.");
    for (const id of row.result.createdIds)
      reference(id, importTargets[row.kind]);
  }
  for (const rows of [
    data.documents,
    data.auditLog,
    data.bookControlEvents,
    data.voucherLines,
    data.voucherCharges,
    data.journalLines,
    data.allocations,
    data.postings,
    data.stockMovements,
    data.loanRepaymentReferences,
    data.loanEvents,
    data.masterImportBatches,
  ])
    ids(rows);
  reference(data.invoiceSettings.bankLedgerId, ledgers);
  for (const voucher of data.vouchers) {
    reference(voucher.partyId, parties);
    reference(voucher.salespersonId ?? null, salespersons);
    reference(voucher.ledgerId, ledgers);
    reference(voucher.toLedgerId, ledgers);
    for (const id of [
      voucher.againstId,
      voucher.sourceId,
      voucher.convertedToId,
    ])
      reference(id, vouchers);
    for (const id of Object.keys(voucher.bankClearings ?? {}))
      reference(id, ledgers);
    if (voucher.snapshot) {
      if (voucher.snapshot.firm.id !== sourceFirmId) throw invalid();
      reference(voucher.snapshot.party?.id ?? null, parties);
      reference(voucher.snapshot.settings.bankLedgerId ?? null, ledgers);
      for (const item of voucher.snapshot.items) reference(item.id, items);
    }
  }
  for (const rows of [
    data.voucherLines,
    data.voucherCharges,
    data.journalLines,
    data.allocations,
    data.postings,
    data.stockMovements,
    data.auditLog,
  ]) {
    for (const row of rows) reference(row.voucherId, vouchers);
  }
  for (const row of [...data.voucherLines, ...data.stockMovements])
    reference(row.itemId, items);
  for (const row of data.allocations) {
    reference(row.billId, vouchers);
    reference(row.openingPartyId, parties);
  }
  for (const row of data.remindersSent) reference(row.partyId, parties);
  for (const row of [
    ...data.openingAccounts,
    ...data.journalLines,
    ...data.postings,
  ])
    accountReference(row.account, { parties, ledgers, accounts });
  for (const document of data.documents) {
    reference(document.partyId, parties);
    reference(document.voucherId, vouchers);
    if (document.accountKey)
      accountReference(document.accountKey, { parties, ledgers, accounts });
  }
  const expected = attachmentManifest(data);
  if (exportDigest(expected) !== exportDigest(payload.attachments))
    throw invalid(
      "The attachment manifest does not match the document records.",
    );
}
