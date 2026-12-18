import { index, pgTable, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { moment } from "./columns";

/**
 * People who asked to delete their account. Until `deleteAfter` the firms they
 * own are locked for everyone; logging in removes the row and cancels it. After
 * that the nightly cleanup erases the account and those firms for good.
 */
export const accountDeletions = pgTable(
  "account_deletions",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    requestedAt: moment("requested_at").notNull().defaultNow(),
    deleteAfter: moment("delete_after").notNull(),
  },
  (t) => [index("account_deletions_due_idx").on(t.deleteAfter)],
);
