import * as demo from "@repo/core";
import * as c from "@repo/contracts";
import type { Client } from "./client";

/** AI bill scanning (doc 37, T69): the server calls Claude; the app never sees the key. */
export interface BillScanService {
  status(): Promise<c.BillScanStatus>;
  scan(input: c.BillScanInput): Promise<c.BillScanResult>;
}

export function billScanServices({ request }: Client): BillScanService {
  return {
    status: () => request("/ai/scan-bill", c.BillScanStatus),
    scan: (input) =>
      request("/ai/scan-bill", c.BillScanResult, {
        body: c.BillScanInput.parse(input),
      }),
  };
}

/** Demo books: no server and no key, so every scan answers with the sample bill. */
export const demoBillScanService: BillScanService = {
  async status() {
    const { features } = await demo.settingsService.features();
    return {
      featureOn: features.aiScan,
      configured: true,
      sample: true,
      model: "sample",
      usedToday: 0,
      limitPerDay: 0,
      month: { scans: 0, inputTokens: 0, outputTokens: 0 },
    };
  },
  async scan() {
    const [firm, parties, items] = await Promise.all([
      demo.firmService.getCurrent(),
      demo.partyService.list("supplier"),
      demo.itemService.list(),
    ]);
    return {
      review: demo.reviewBillScan(demo.SAMPLE_BILL_SCAN, {
        firmStateCode: firm.stateCode,
        today: demo.today(),
        parties: parties.map((r) => r.party),
        items: items.map((r) => r.item),
      }),
      replay: false,
      sample: true,
      usage: { usedToday: 0, limitPerDay: 0 },
    };
  },
};
