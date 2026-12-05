import { router, useLocalSearchParams } from "expo-router";
import { useServiceMutation } from "@/data/scopedHooks";
import { useRefreshAll } from "@/data/queries";

/**
 * A bank statement line being turned into an entry (doc 37, T45): the form
 * opens filled from the line, and once saved the line is matched to the new
 * entry (which ticks it off on the line's date).
 */
export interface BankLinePrefill {
  statementId: string;
  lineId: string;
  version: number;
  date: string;
  /** Paise. */
  amount: number;
  ledgerId: string;
  reference: string;
  narration: string;
}

export function bankLineHref(
  path: "/receipt/new" | "/payment/new" | "/expense/new",
  line: BankLinePrefill & { partyId?: string },
) {
  const query = new URLSearchParams({
    bankStatement: line.statementId,
    bankLine: line.lineId,
    bankLineVersion: String(line.version),
    date: line.date,
    amount: String(line.amount),
    ledgerId: line.ledgerId,
    reference: line.reference,
    narration: line.narration,
    ...(line.partyId ? { partyId: line.partyId } : {}),
  });
  return `${path}?${query.toString()}`;
}

export function useBankLinePrefill(): BankLinePrefill | undefined {
  const p = useLocalSearchParams<{
    bankStatement?: string;
    bankLine?: string;
    bankLineVersion?: string;
    date?: string;
    amount?: string;
    ledgerId?: string;
    reference?: string;
    narration?: string;
  }>();
  const amount = Number(p.amount);
  if (
    !p.bankStatement ||
    !p.bankLine ||
    !p.date ||
    !p.ledgerId ||
    !Number.isSafeInteger(amount) ||
    amount <= 0
  )
    return undefined;
  return {
    statementId: p.bankStatement,
    lineId: p.bankLine,
    version: Number(p.bankLineVersion) || 1,
    date: p.date,
    amount,
    ledgerId: p.ledgerId,
    reference: (p.reference ?? "").slice(0, 60),
    narration: (p.narration ?? "").slice(0, 300),
  };
}

/** After saving: match the line to the new entry and go back to the statement. */
export function useLinkBankLine() {
  const refresh = useRefreshAll();
  const link = useServiceMutation({
    mutationFn: (
      services,
      input: { line: BankLinePrefill; voucherId: string },
    ) =>
      services.bankStatementService.act(
        input.line.statementId,
        input.line.lineId,
        input.line.version,
        { action: "match", voucherId: input.voucherId },
      ),
    onSuccess: refresh,
  });
  return async (line: BankLinePrefill, voucherId: string) => {
    try {
      await link.mutateAsync({ line, voucherId });
    } finally {
      // Saved either way; the statement shows the line (matched or to match).
      // Back to the statement the form was opened from (it refreshes).
      if (router.canGoBack()) router.back();
      else router.replace(`/bank-statements/${line.statementId}`);
    }
  };
}
