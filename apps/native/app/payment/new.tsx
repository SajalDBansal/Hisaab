import { useLocalSearchParams } from "expo-router";
import { MoneyForm } from "@/forms/MoneyForm";
import { useBankLinePrefill } from "@/forms/bankLine";

/** Pay a supplier (with optional TDS). Open with ?partyId=… to pre-select the supplier. */
export default function NewPaymentScreen() {
  const { partyId, refund } = useLocalSearchParams<{
    partyId?: string;
    refund?: string;
  }>();
  // Made from a bank statement line (doc 37, T45).
  const bankLine = useBankLinePrefill();
  // ?refund=1: pay a customer back their unused credit (doc 37, T05).
  return (
    <MoneyForm
      kind="payment"
      initialPartyId={partyId}
      refund={!!refund}
      bankLine={bankLine}
    />
  );
}
