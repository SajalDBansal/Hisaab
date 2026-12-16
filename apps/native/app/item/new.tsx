import { useLocalSearchParams } from "expo-router";
import { ItemForm } from "@/forms/ItemForm";

/** /item/new — `pick=1` when opened from a sale or purchase form; `name` and `hsn` from a scanned bill. */
export default function NewItemScreen() {
  const { pick, name, hsn } = useLocalSearchParams<{
    pick?: string;
    name?: string;
    hsn?: string;
  }>();
  return <ItemForm pick={pick === "1"} initial={{ name, hsn }} />;
}
