import { Voucher } from "@repo/contracts";
import { z } from "zod";
import {
  Bom,
  BomCostSheet,
  ProductionRow,
  JobWorkOrderRow,
  JobWorkStockRow,
  Godown,
  GodownStockRow,
  StockTransferRow,
  SerialRow,
} from "@repo/contracts/src/inventory";
import type {
  godownService,
  jobWorkService,
  manufacturingService,
  serialService,
} from "@repo/core";
import type { Client } from "./client";
import { matchVersion } from "./masterServices";

/** Godowns and stock transfers (doc 37, T32) against the API; same shapes as the demo. */
export function godownServices(client: Client): typeof godownService {
  const { request } = client;
  return {
    list: () => request("/inventory/godowns", z.array(Godown)),
    save: (input, id?: string, version?: number) =>
      id
        ? request(`/inventory/godowns/${id}`, Godown, {
            method: "PUT",
            body: input,
            headers: matchVersion(version),
          })
        : request("/inventory/godowns", Godown, { body: input }),
    stock: (date?: string) =>
      request(
        `/inventory/godown-stock${date ? `?date=${date}` : ""}`,
        z.array(GodownStockRow),
      ),
    transfers: () => request("/inventory/transfers", z.array(StockTransferRow)),
    transfer: (input) =>
      request("/inventory/transfers", Voucher, { body: input }),
  };
}

/** Serial-wise report (doc 37, T33) against the API. */
export function serialServices(client: Client): typeof serialService {
  return {
    report: (search?: string) =>
      client.request(
        `/inventory/serials${search ? `?search=${encodeURIComponent(search)}` : ""}`,
        z.array(SerialRow),
      ),
  };
}

/** Manufacturing (doc 37, T40) against the API; same shapes as the demo. */
export function manufacturingServices(
  client: Client,
): typeof manufacturingService {
  const { request } = client;
  return {
    boms: () => request("/inventory/boms", z.array(Bom)),
    saveBom: (input, id?: string, version?: number) =>
      id
        ? request(`/inventory/boms/${id}`, Bom, {
            method: "PUT",
            body: input,
            headers: matchVersion(version),
          })
        : request("/inventory/boms", Bom, { body: input }),
    costSheet: (id) => request(`/inventory/boms/${id}/cost`, BomCostSheet),
    productions: () =>
      request("/inventory/productions", z.array(ProductionRow)),
    produce: (input) =>
      request("/inventory/productions", Voucher, { body: input }),
  };
}

/** Job work (doc 37, T41) against the API; same shapes as the demo. */
export function jobWorkServices(client: Client): typeof jobWorkService {
  const { request } = client;
  return {
    orders: () =>
      request("/inventory/job-work/orders", z.array(JobWorkOrderRow)),
    stock: () => request("/inventory/job-work/stock", z.array(JobWorkStockRow)),
    order: (input) =>
      request("/inventory/job-work/orders", Voucher, { body: input }),
    move: (input) =>
      request("/inventory/job-work/moves", Voucher, { body: input }),
  };
}
