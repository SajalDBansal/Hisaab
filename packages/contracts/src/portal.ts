import { z } from "zod";
import { Id, IsoDate, IsoDateTime, Paise } from "./common";

// Customer/vendor portal (doc 37, T15).

/** A party's current link, for the firm's own screens. */
export const PortalLink = z.object({
  url: z.string(),
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
  views: z.number().int(),
  lastViewedAt: IsoDateTime.nullable(),
  /** Network part only, e.g. 103.21.4.0. */
  lastViewedIp: z.string().nullable(),
});
export const PortalLinkView = z.object({ link: PortalLink.nullable() });
export const PortalLinkCreate = z.strictObject({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
});

/** The public link's path parameters; anything else is refused before the database. */
export const PortalTokenParams = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/),
});
export const PortalBillParams = PortalTokenParams.extend({ id: Id });
export const PortalQuery = z.object({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});

const Money = Paise;
/** Everything a party sees. The response schema drops any field not listed here. */
export const PortalData = z.object({
  firm: z.object({
    name: z.string(),
    address: z.string(),
    gstin: z.string(),
    phone: z.string(),
    email: z.string(),
  }),
  party: z.object({
    name: z.string(),
    type: z.enum(["customer", "supplier"]),
    gstin: z.string(),
    city: z.string(),
  }),
  period: z.object({ from: IsoDate, to: IsoDate }),
  statement: z.object({
    opening: Money,
    closing: Money,
    totalDebit: Money,
    totalCredit: Money,
    balanceText: z.string(),
    rows: z.array(
      z.object({
        date: z.string(),
        number: z.string(),
        type: z.string(),
        particulars: z.string(),
        debit: Money,
        credit: Money,
        balance: Money,
      }),
    ),
  }),
  openBills: z.array(
    z.object({
      id: Id.nullable(),
      number: z.string(),
      date: IsoDate,
      dueDate: IsoDate,
      amount: Money,
      pending: Money,
      overdueDays: z.number().int(),
    }),
  ),
  due: Money,
  upi: z.object({ link: z.string(), qrSvg: z.string() }).nullable(),
  expiresAt: IsoDateTime,
});

export type PortalLinkView = z.infer<typeof PortalLinkView>;
export type PortalData = z.infer<typeof PortalData>;
