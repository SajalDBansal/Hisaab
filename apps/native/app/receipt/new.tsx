import { useLocalSearchParams } from "expo-router";
import { MoneyForm } from "@/forms/MoneyForm";
import { useBankLinePrefill } from "@/forms/bankLine";

/** Receive money from a customer. Open with ?partyId=… to pre-select the customer. */
export default function NewReceiptScreen() {
  const { partyId, refund } = useLocalSearchParams<{
    partyId?: string;
    refund?: string;
  }>();
  // Made from a bank statement line (doc 37, T45).
  const bankLine = useBankLinePrefill();
  // ?refund=1: a supplier pays back our unused credit (doc 37, T05).
  return (
    <MoneyForm
      kind="receipt"
      initialPartyId={partyId}
      refund={!!refund}
      bankLine={bankLine}
    />
  );
}
