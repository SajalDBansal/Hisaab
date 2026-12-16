import { useLocalSearchParams } from "expo-router";
import type { PartyType } from "@repo/core";
import { PartyForm } from "@/forms/PartyForm";

/**
 * /party/new?type=supplier — `pick=1` when opened from a sale or purchase form;
 * `name` and `gstin` when read from a scanned bill (doc 37, T69).
 */
export default function NewPartyScreen() {
  const { type, pick, name, gstin } = useLocalSearchParams<{
    type?: PartyType;
    pick?: string;
    name?: string;
    gstin?: string;
  }>();
  return (
    <PartyForm
      type={type === "supplier" ? "supplier" : "customer"}
      pick={pick === "1"}
      initial={{ name, gstin }}
    />
  );
}
