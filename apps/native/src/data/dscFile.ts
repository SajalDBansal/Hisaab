import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";

const MAX_BYTES = 100_000;

/** Pick a .pfx/.p12 certificate (doc 37, T17) as base64. */
export async function pickDscFile(): Promise<{
  name: string;
  base64: string;
} | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ["application/x-pkcs12", "application/octet-stream", "*/*"],
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (picked.canceled) return null;
  const asset = picked.assets[0];
  if (!asset || !/\.(pfx|p12)$/i.test(asset.name))
    throw new Error("Choose a .pfx or .p12 file.");
  const file = new File(asset.uri);
  try {
    if (!file.exists || file.size < 1 || file.size > MAX_BYTES)
      throw new Error("Choose a certificate file under 100 KB.");
    return { name: asset.name, base64: await file.base64() };
  } finally {
    // The copy in the cache holds the private key: don't leave it there.
    if (file.exists) file.delete();
  }
}
