# Trying Email, Bill Scanning and Tally for Real

Automatic tests use stand-ins for these three: no real mailbox, no real AI call and no
real Tally. Do these checks once before customers rely on them. Use a **test firm**
and your own email address as the customer's, so nothing reaches a real customer.

| Trial | You need | Cost | Tried for real |
| ----- | -------- | ---- | -------------- |
| Bill scanning | Claude API key | A small charge per scan | Not yet |
| Email | A mailbox that allows SMTP | None | Not yet |
| Tally | TallyPrime with an empty company | None | Not yet |

Keys and passwords go only into `.env` files or the app's own password field. Never
put them in chat, email, screenshots or Git.

## Before you start

1. The database must be at migration `0057`: in `apps/api`, run `bun run db:migrate`.
2. Start the API and the worker: `bun run dev:api` and `bun run dev:worker`.
3. Restart both whenever you change a `.env` file.

## 1. Bill scanning

1. Make a key in the [Claude Console](https://platform.claude.com) and set a low
   monthly spend limit there.
2. In `apps/api/.env`, set `ANTHROPIC_API_KEY=<key>` and restart the API.
3. In the app, open **Settings → Features** and turn on **AI bill scanning**.
4. Open a new purchase and tap **Scan bill**. Try three bills: a clear printed one, a
   photo taken at an angle in poor light, and a PDF from a supplier.
5. For each, compare every field with the paper: supplier, GSTIN, bill number, date, each
   line's quantity, rate and GST, and the total.

**It passes if** the clear bill needs no correction, and anything misread on the others
is marked for checking rather than filled in silently. Nothing may be saved until you
tap Save. A firm can scan 30 bills a day.

## 2. Email from your own mailbox

1. Get SMTP details from your provider. Gmail and many others need an **app password**,
   not your normal one.
2. Run `openssl rand -base64 32` once. Put the result as `MAIL_SECRET_KEY=` in **both**
   `apps/api/.env` and `apps/worker/.env`, the same value. Restart both. Keep a copy
   somewhere safe: if it is lost, every firm must enter its password again.
3. In **Settings → Email**, fill in the server and sender, save, then tap **Send test
   email**. It goes to your login address.
4. Make a customer with your own email address. Open one of their bills and send it with
   the email icon. Open their statement of account and send that too.
5. In **Settings → Reminders**, turn on **Email reminders automatically**. Give the
   customer an overdue bill. The reminder goes out at the next 10 am run.
6. Change the server name and leave the password empty. The app must ask for the
   password again.

**It passes if** each email arrives outside the spam folder, shows your business name,
has a PDF that opens, and appears as sent under **Send log**. The reminder must come only
once that day.

## 3. Tally

1. In TallyPrime, create an **empty test company** with exactly the same name as the firm
   in Hisaab. Never import into a company you use.
2. In **Settings → Export to Tally**, choose masters and vouchers for one month and
   download the file.
3. In TallyPrime, import the masters first, then the vouchers, from that file. Read the
   import summary: it lists anything refused.
4. Compare with Hisaab for the same dates:
   - Trial Balance total and each ledger's closing balance
   - one sale, one purchase and one credit note, line by line
   - one customer's pending bills
   - GST rate on one stock item
   - closing stock quantity for three items

**It passes if** nothing is refused and the figures match. These are left out on purpose:
estimates and orders, stock transfers, production, job work, challans, godowns,
batches and serial numbers.

## Afterwards

Write the date and result in the table above. If something fails, note the step, the
exact message and which bill or entry it was, with keys and customer details removed.
