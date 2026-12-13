import * as c from "@repo/contracts";
import { PAGE_SIZE, stockValue } from "@repo/core";
import { z } from "zod";
import { type Client, pageQuery, queryString, statementPageOf } from "./client";
import type { Services } from "./services";

// Updates require the version shown when the form opened, never a freshly fetched version.
export function matchVersion(version?: number) {
  if (version === undefined)
    throw new Error("Reopen this entry before editing it.");
  return { "if-match": String(version) };
}

export function masterServices(client: Client) {
  const { request, pages } = client;
  return {
    partyService: {
      allocatePayments: (id) =>
        request(
          `/parties/${id}/allocate-payments`,
          z.object({ allocated: c.NonNegativePaise }),
          { body: {} },
        ),
      list: async (type) =>
        (
          await pages("/parties", c.PartyListRow, { type, sort: "balance" })
        ).map((party) => ({
          party,
          balance: party.balance,
          overdueAmount: party.overdueAmount,
          maxOverdueDays: party.maxOverdueDays,
        })),
      page: async (query) => {
        const page = await request(
          `/parties/page${pageQuery(query)}`,
          c.PartyPage,
        );
        return {
          ...page,
          items: page.items.map((party) => ({
            party,
            balance: party.balance,
            overdueAmount: party.overdueAmount,
            maxOverdueDays: party.maxOverdueDays,
          })),
        };
      },
      get: (id) => request(`/parties/${id}`, c.PartyDetail),
      items: (id) => request(`/parties/${id}/items`, c.PartyItems),
      itemRates: (id, itemId) =>
        request(`/parties/${id}/items/${itemId}`, z.array(c.TradeRateEntry)),
      create: (input) => request("/parties", c.PartyRow, { body: input }),
      update: (id, input, version?: number) =>
        request(`/parties/${id}`, c.PartyRow, {
          method: "PUT",
          body: input,
          headers: matchVersion(version),
        }),
    } satisfies Services["partyService"],
    itemService: {
      lots: (date) =>
        request(
          `/items/stock-lots${queryString({ date })}`,
          z.array(c.StockLot),
        ),
      list: async () =>
        (await pages("/items", c.ItemRow)).map((item) => ({
          item,
          qty: item.stock,
          value: item.value ?? stockValue(item, item.stock),
          lowStock: item.lowStock,
          overStock: item.overStock,
        })),
      page: async (query) => {
        const page = await request(
          `/items/page${pageQuery(query)}`,
          c.ItemPage,
        );
        return {
          ...page,
          items: page.items.map((item) => ({
            item,
            qty: item.stock,
            value: item.value ?? 0,
            lowStock: item.lowStock,
            overStock: item.overStock,
          })),
        };
      },
      get: (id) => request(`/items/${id}`, c.ItemDetail),
      parties: (id) => request(`/items/${id}/parties`, c.ItemParties),
      movementPage: (id, query) =>
        request(
          `/items/${id}/movements${pageQuery({ cursor: query.cursor })}`,
          c.MovementPage,
        ),
      create: (input) => request("/items", c.ItemRow, { body: input }),
      update: (id, input, version?: number) =>
        request(`/items/${id}`, c.ItemRow, {
          method: "PUT",
          body: input,
          headers: matchVersion(version),
        }),
    } satisfies Services["itemService"],
    ledgerService: {
      create: (input) => request("/ledgers", c.LedgerRow, { body: input }),
      saveChequeLayout: (id, layout, version?: number) =>
        request(`/ledgers/${id}/cheque-layout`, c.LedgerRow, {
          method: "PUT",
          body: { layout },
          headers: matchVersion(version),
        }),
      listCashAndBank: async () =>
        (await request("/ledgers", z.array(c.LedgerRow))).map((ledger) => ({
          ledger,
          balance: ledger.balance,
        })),
      statement: (id, tax) =>
        request(
          `/ledgers/${id}/statement${queryString({ tax })}`,
          c.LedgerStatement,
        ),
      statementPage: async (id, tax, query) =>
        statementPageOf(
          await request(
            `/ledgers/${id}/statement${pageQuery({ tax, limit: PAGE_SIZE, cursor: query.cursor })}`,
            c.LedgerStatement,
          ),
        ),
    } satisfies Services["ledgerService"],
    unitService: {
      list: () => request("/units", z.array(c.UnitRow)),
      add: (input) => request("/units", c.UnitRow, { body: input }),
      setEnabled: (name, enabled) =>
        request(`/units/${encodeURIComponent(name)}`, c.UnitRow, {
          method: "PATCH",
          body: { enabled },
        }),
      remove: async (name) => {
        await request(
          `/units/${encodeURIComponent(name)}`,
          z.object({ ok: z.boolean() }),
          { method: "DELETE" },
        );
      },
    } satisfies Services["unitService"],
    customFieldService: {
      list: () => request("/settings/custom-fields", z.array(c.CustomField)),
      save: (input, id?: string, version?: number) =>
        id
          ? request(`/settings/custom-fields/${id}`, c.CustomField, {
              method: "PUT",
              body: input,
              headers: matchVersion(version),
            })
          : request("/settings/custom-fields", c.CustomField, { body: input }),
    } satisfies Services["customFieldService"],
  };
}
