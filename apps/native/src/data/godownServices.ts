import { Voucher } from "@repo/contracts";
import { z } from "zod";
import {
  Godown,
  GodownStockRow,
  StockTransferRow,
} from "@repo/contracts/src/inventory";
import type { godownService } from "@repo/core";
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
