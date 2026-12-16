import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { schema, type Db } from "../../db/client";
import { AppError } from "../../lib/app-error";

const { accountDeletions, member } = schema;

/** Days between the request and the permanent deletion. The privacy policy states it too. */
export const DELETION_DAYS = 30;

export interface FirmFileStorage {
  /** Removes every stored file of the firm: documents, thumbnails, PDFs, logos. */
  removeFirmFiles(firmId: string, signal?: AbortSignal): Promise<void>;
}

/** When the firm will be deleted because its owner is leaving; null for a normal firm. */
export async function firmClosingOn(db: Db, firmId: string) {
  const [row] = await db
    .select({ deleteAfter: accountDeletions.deleteAfter })
    .from(member)
    .innerJoin(accountDeletions, eq(accountDeletions.userId, member.userId))
    .where(and(eq(member.organizationId, firmId), eq(member.role, "owner")));
  return row?.deleteAfter ?? null;
}

/** Books the deletion and logs the person out everywhere, in one transaction. */
export async function requestAccountDeletion(
  db: Db,
  userId: string,
  now = new Date(),
) {
  const deleteAfter = new Date(now.getTime() + DELETION_DAYS * 86_400_000);
  await db.transaction(async (tx) => {
    await tx
      .insert(accountDeletions)
      .values({ userId, requestedAt: now, deleteAfter })
      .onConflictDoNothing();
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
  });
  return deleteAfter;
}

/** Logging in again keeps the account and unlocks its firms. */
export async function cancelAccountDeletion(db: Db, userId: string) {
  await db.delete(accountDeletions).where(eq(accountDeletions.userId, userId));
}

/**
 * Erases the accounts whose waiting time is over, with the firms they own.
 * One person per transaction; a failure leaves that person for the next night.
 */
export async function purgeDueAccounts(
  db: Db,
  storage: FirmFileStorage | undefined,
  options: { now?: Date; signal?: AbortSignal } = {},
) {
  const now = options.now ?? new Date();
  const due = await db
    .select({ userId: accountDeletions.userId })
    .from(accountDeletions)
    .where(lte(accountDeletions.deleteAfter, now))
    .orderBy(asc(accountDeletions.deleteAfter));
  let accounts = 0;
  let firms = 0;
  const failed: unknown[] = [];
  for (const { userId } of due) {
    if (options.signal?.aborted) break;
    try {
      const erased = await purgeAccount(db, storage, userId, now, options);
      if (erased === null) continue;
      accounts++;
      firms += erased;
    } catch (error) {
      failed.push(error);
    }
  }
  return { accounts, firms, failed };
}

async function purgeAccount(
  db: Db,
  storage: FirmFileStorage | undefined,
  userId: string,
  now: Date,
  options: { signal?: AbortSignal },
) {
  return db.transaction(async (tx) => {
    // Held to the end: a login at this moment waits, so it can't cancel halfway.
    const [row] = await tx
      .select({ userId: accountDeletions.userId })
      .from(accountDeletions)
      .where(
        and(
          eq(accountDeletions.userId, userId),
          lte(accountDeletions.deleteAfter, now),
        ),
      )
      .for("update", { skipLocked: true });
    if (!row) return null;
    const owned = await tx
      .select({ firmId: member.organizationId })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.role, "owner")));
    // Files before rows: once the rows are gone nothing says which files are left.
    for (const { firmId } of owned)
      await removeFiles(tx as unknown as Db, storage, firmId, options.signal);
    if (owned.length)
      await eraseFirms(
        tx as unknown as Db,
        owned.map((f) => f.firmId),
      );
    // Retry answers kept for this person in other people's firms.
    await tx
      .delete(schema.operationReceipts)
      .where(eq(schema.operationReceipts.userId, userId));
    await tx
      .delete(schema.recoveryIdentityTickets)
      .where(eq(schema.recoveryIdentityTickets.userId, userId));
    const [person] = await tx
      .select({ email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.id, userId));
    if (person) {
      await tx
        .delete(schema.invitation)
        .where(sql`lower(${schema.invitation.email}) = lower(${person.email})`);
      // Codes sent by email are kept under "<purpose>-otp-<email>".
      await tx
        .delete(schema.verification)
        .where(
          sql`right(lower(${schema.verification.identifier}), ${person.email.length + 5}::int) = '-otp-' || lower(${person.email})`,
        );
    }
    // Login, sessions, memberships and two-factor go with the person. Other firms'
    // history keeps the name: it is written into each entry, not looked up.
    await tx.delete(schema.user).where(eq(schema.user.id, userId));
    return owned.length;
  });
}

async function removeFiles(
  db: Db,
  storage: FirmFileStorage | undefined,
  firmId: string,
  signal?: AbortSignal,
) {
  try {
    if (!storage)
      throw new AppError(
        "STORAGE_UNAVAILABLE",
        "Document storage is not configured.",
        503,
      );
    await storage.removeFirmFiles(firmId, signal);
  } catch (error) {
    // Without storage there is nothing to remove, unless the firm has uploaded files.
    if (!(error instanceof AppError && error.code === "STORAGE_UNAVAILABLE"))
      throw error;
    const [file] = await db
      .select({ id: schema.documents.id })
      .from(schema.documents)
      .where(
        and(
          eq(schema.documents.firmId, firmId),
          isNotNull(schema.documents.s3Key),
        ),
      )
      .limit(1);
    if (file) throw error;
  }
}

/**
 * Deletes every row of these firms. The order comes from the database's own
 * foreign keys, so a new firm table is covered without a change here.
 *
 * shortcut: pausing the append-only guards locks those tables against writes by
 * every firm while it runs (a short job at night); move the check into the
 * guards themselves if deletions become frequent.
 */
async function eraseFirms(db: Db, firmIds: string[]) {
  const ids = sql`array[${sql.join(
    firmIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]`;
  await db.execute(sql`set local lock_timeout = '30s'`);
  // Years of entries take longer than the usual limit for one statement.
  await db.execute(sql`set local statement_timeout = 0`);
  const { rows: tables } = await db.execute<{ name: string; guarded: boolean }>(
    sql`
    select quote_ident(c.relname) as name,
      exists (select 1 from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal) as guarded
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'firm_id' and not a.attisdropped
    where c.relkind = 'r'
    order by c.relname`,
  );
  const { rows: links } = await db.execute<{
    child: string;
    parent: string;
    column: string;
  }>(sql`
    select quote_ident(child.relname) as child, quote_ident(parent.relname) as parent,
      quote_ident(a.attname) as "column"
    from pg_constraint k
    join pg_class child on child.oid = k.conrelid
    join pg_class parent on parent.oid = k.confrelid
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f'`);

  const guarded = tables.filter((t) => t.guarded);
  for (const { name } of guarded)
    await db.execute(sql.raw(`alter table ${name} disable trigger user`));

  const left = new Set(tables.map((t) => t.name));
  while (left.size) {
    // A table can go once no remaining table points at it.
    const free = [...left].filter(
      (name) =>
        !links.some(
          (l) => l.parent === name && l.child !== name && left.has(l.child),
        ),
    );
    if (!free.length)
      throw new Error(`Firm tables point at each other: ${[...left].join()}`);
    for (const name of free) {
      // Rows that point at rows of the same table (a return at its bill) let go first.
      const own = links.filter((l) => l.parent === name && l.child === name);
      if (own.length)
        await db.execute(
          sql`update ${sql.raw(name)} set ${sql.raw(
            own.map((l) => `${l.column} = null`).join(", "),
          )} where firm_id = any(${ids})`,
        );
      await db.execute(
        sql`delete from ${sql.raw(name)} where firm_id = any(${ids})`,
      );
      left.delete(name);
    }
  }
  await db.execute(sql`delete from organization where id = any(${ids})`);

  for (const { name } of guarded)
    await db.execute(sql.raw(`alter table ${name} enable trigger user`));
}
