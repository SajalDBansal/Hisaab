import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { attachmentLock } from "./attachmentRecovery";
import type { OfflineStore } from "./offlineStore.types";
import { storedFile } from "./storedFile";

const encoder = new TextEncoder();
/** A plain loop: Uint8Array.from with a callback takes seconds for a large cache on a phone. */
function decodeBase64(value: string) {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
const folder = () => new Directory(Paths.document, "offline-books-v1");
async function encryptionKey() {
  return attachmentLock("offline-encryption-key", async () => {
    const stored = await SecureStore.getItemAsync("hisaab.offline.key.v1");
    if (stored) return Crypto.AESEncryptionKey.import(stored, "base64");
    // As in replicaStore: files a phone backup brought without their key can
    // never be opened, and would fail every screen that looks at them.
    if (folder().exists) folder().delete();
    const key = await Crypto.AESEncryptionKey.generate();
    await SecureStore.setItemAsync(
      "hisaab.offline.key.v1",
      await key.encoded("base64"),
      { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY },
    );
    return key;
  });
}
async function files(key: string) {
  const id = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    key,
  );
  const directory = folder();
  return {
    directory,
    published: new File(directory, `${id}.sealed`),
    next: new File(directory, `${id}.next`),
  };
}
export async function sealLocal(key: string, value: string) {
  return (
    await Crypto.aesEncryptAsync(encoder.encode(value), await encryptionKey(), {
      additionalData: encoder.encode(key),
    })
  ).combined("base64");
}
export async function openLocal(key: string, value: string) {
  return new TextDecoder().decode(
    await Crypto.aesDecryptAsync(
      // Android requires bytes here despite Expo's base64 string overload.
      Crypto.AESSealedData.fromCombined(decodeBase64(value)),
      await encryptionKey(),
      { additionalData: encoder.encode(key) },
    ),
  );
}
export const offlineStore: OfflineStore = {
  async get(key) {
    const { published, next } = await files(key);
    await encryptionKey(); // a first key clears unreadable files before they are read
    const source = storedFile(published, next);
    return source && openLocal(key, await source.text());
  },
  async set(key, value) {
    const { directory, published, next } = await files(key);
    const sealed = await Crypto.aesEncryptAsync(
      encoder.encode(value),
      await encryptionKey(),
      { additionalData: encoder.encode(key) },
    );
    directory.create({ intermediates: true, idempotent: true });
    const temporary = new File(directory, next.name);
    if (!published.exists && next.exists) await next.move(published);
    await temporary.write(await sealed.combined("base64"));
    await temporary.move(published, { overwrite: true });
  },
  async remove(key) {
    const { published, next } = await files(key);
    if (published.exists) published.delete();
    if (next.exists) next.delete();
  },
  lock: (key, work) => attachmentLock(`offline:${key}`, work),
};
