import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { sqlReplicaStore, type SqlConnection } from "./sqlStore";

/** The phone keeps the books in its own SQLite database. */
export const replicaSupported = true;

const KEY_NAME = "hisaab.books.key.v1";
const FILE_NAME = "hisaab-books.db";

/** The database key: random, kept in the phone's secure storage, never sent anywhere. */
async function databaseKey() {
  const stored = await SecureStore.getItemAsync(KEY_NAME);
  if (stored) return stored;
  // A phone backup can bring the file to a new phone, but never its key. Without
  // the key it can't be opened, so start again; the books download anew.
  await SQLite.deleteDatabaseAsync(FILE_NAME).catch(() => undefined);
  const key = Array.from(Crypto.getRandomBytes(32), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  await SecureStore.setItemAsync(KEY_NAME, key, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return key;
}

// The file is encrypted with SQLCipher (the expo-sqlite plugin in app.json).
export const replicaStore = sqlReplicaStore(async () => {
  const key = await databaseKey();
  const db = await SQLite.openDatabaseAsync(FILE_NAME);
  await db.execAsync(`PRAGMA key = "x'${key}'"; PRAGMA journal_mode = WAL;`);
  return db as unknown as SqlConnection;
});
