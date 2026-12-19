import type { ReplicaKind, ReplicaMeta, ReplicaStore } from "@repo/core";

/** The parts of an expo-sqlite database this uses (tests pass bun:sqlite). */
export interface SqlConnection {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: (string | number)[]): Promise<unknown>;
  getAllAsync<T>(source: string, ...params: (string | number)[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS replica_rows (
  owner TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (owner, kind, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS replica_meta (
  owner TEXT PRIMARY KEY NOT NULL,
  json TEXT NOT NULL
);`;

/** Well under SQLite's limit on values per statement. */
const ROWS_PER_CALL = 100;

/**
 * The books on the phone in SQLite: one row per party, item and voucher, so a
 * sync writes only what changed. Each sync is one transaction: the rows and the
 * new cursor are saved together, or not at all.
 *
 * Everything runs on one connection, one call at a time. expo-sqlite's exclusive
 * transactions open a second connection without the encryption key, so in a real
 * build (Expo Go doesn't encrypt) every save through them fails.
 */
export function sqlReplicaStore(
  connect: () => Promise<SqlConnection>,
): ReplicaStore {
  let ready: Promise<SqlConnection> | null = null;
  const db = () =>
    (ready ??= connect().then(async (conn) => {
      await conn.execAsync(SCHEMA);
      return conn;
    }));
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: (conn: SqlConnection) => Promise<T>) => {
    const run = turn.then(db).then(task);
    turn = run.catch(() => undefined);
    return run;
  };
  return {
    read: (owner) =>
      inTurn(async (conn) => {
        const [meta] = await conn.getAllAsync<{ json: string }>(
          "SELECT json FROM replica_meta WHERE owner = ?",
          owner,
        );
        const rows = await conn.getAllAsync<{
          kind: ReplicaKind;
          json: string;
        }>("SELECT kind, json FROM replica_rows WHERE owner = ?", owner);
        return {
          meta: meta ? (JSON.parse(meta.json) as ReplicaMeta) : null,
          rows,
        };
      }),
    write: (owner, batch) =>
      inTurn((conn) =>
        conn.withTransactionAsync(async () => {
          if (batch.reset)
            await conn.runAsync(
              "DELETE FROM replica_rows WHERE owner = ?",
              owner,
            );
          // One call per row took 5 s for 3,000 entries and held up the app.
          for (let i = 0; i < batch.upserts.length; i += ROWS_PER_CALL) {
            const rows = batch.upserts.slice(i, i + ROWS_PER_CALL);
            await conn.runAsync(
              `INSERT OR REPLACE INTO replica_rows (owner, kind, id, json) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}`,
              ...rows.flatMap((row) => [owner, row.kind, row.id, row.json]),
            );
          }
          for (const row of batch.removes)
            await conn.runAsync(
              "DELETE FROM replica_rows WHERE owner = ? AND kind = ? AND id = ?",
              owner,
              row.kind,
              row.id,
            );
          await conn.runAsync(
            "INSERT OR REPLACE INTO replica_meta (owner, json) VALUES (?, ?)",
            owner,
            JSON.stringify(batch.meta),
          );
        }),
      ),
    clear: (owner) =>
      inTurn((conn) =>
        conn.withTransactionAsync(async () => {
          if (owner) {
            await conn.runAsync(
              "DELETE FROM replica_rows WHERE owner = ?",
              owner,
            );
            await conn.runAsync(
              "DELETE FROM replica_meta WHERE owner = ?",
              owner,
            );
          } else {
            await conn.runAsync("DELETE FROM replica_rows");
            await conn.runAsync("DELETE FROM replica_meta");
          }
        }),
      ),
  };
}
