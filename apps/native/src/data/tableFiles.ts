import { readTable } from "@repo/core";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

export const MAX_TABLE_FILE_BYTES = 5_000_000;
const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Pick a CSV or Excel (.xlsx) file and read its first sheet into rows (doc 37, T44/T45). */
export async function pickTableFile(): Promise<{
  name: string;
  rows: string[][];
} | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ["text/csv", "text/comma-separated-values", "text/plain", XLSX],
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (picked.canceled) return null;
  const asset = picked.assets[0];
  if (!asset || !/\.(csv|xlsx)$/i.test(asset.name))
    throw new Error("Choose a .csv or .xlsx file.");
  const file = new File(asset.uri);
  if (!file.exists || file.size < 1 || file.size > MAX_TABLE_FILE_BYTES)
    throw new Error("Choose a file between 1 byte and 5 MB.");
  return { name: asset.name, rows: readTable(asset.name, await file.bytes()) };
}

/** Save a template or log through the share sheet. */
export async function saveTableFile(
  fileName: string,
  data: string | Uint8Array,
) {
  if (!/^[\w.-]{1,120}\.(csv|xlsx)$/.test(fileName))
    throw new Error("Invalid file name.");
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("File sharing is unavailable on this device.");
  const file = new File(Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  await file.write(data);
  const xlsx = fileName.endsWith(".xlsx");
  await Sharing.shareAsync(file.uri, {
    mimeType: xlsx ? XLSX : "text/csv",
    UTI: xlsx
      ? "org.openxmlformats.spreadsheetml.sheet"
      : "public.comma-separated-values-text",
    dialogTitle: fileName,
  });
}
