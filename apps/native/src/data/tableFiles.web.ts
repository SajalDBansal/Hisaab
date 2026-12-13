import { readTable } from "@repo/core";

export const MAX_TABLE_FILE_BYTES = 5_000_000;

/** Pick a CSV or Excel (.xlsx) file and read its first sheet into rows (doc 37, T44/T45). */
export function pickTableFile(): Promise<{
  name: string;
  rows: string[][];
} | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.xlsx,text/csv";
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        if (!/\.(csv|xlsx)$/i.test(file.name))
          throw new Error("Choose a .csv or .xlsx file.");
        if (file.size < 1 || file.size > MAX_TABLE_FILE_BYTES)
          throw new Error("Choose a file between 1 byte and 5 MB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        resolve({ name: file.name, rows: readTable(file.name, bytes) });
      } catch (error) {
        reject(error);
      }
    };
    input.click();
  });
}

/** Download a template or log. */
export async function saveTableFile(
  fileName: string,
  data: string | Uint8Array,
) {
  if (!/^[\w.-]{1,120}\.(csv|xlsx)$/.test(fileName))
    throw new Error("Invalid file name.");
  const blob = new Blob([data as BlobPart], {
    type: fileName.endsWith(".xlsx")
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
