/**
 * Optional modules a firm switches on in Settings → Features (doc 37, Phase 3).
 * Everything is off by default, so a firm sees no new screens or fields until
 * the owner turns a module on. Switching one off hides it again; data already
 * saved is kept and comes back when it is switched on.
 */

export const FEATURE_KEYS = [
  "godowns",
  "serials",
  "barcodes",
  "manufacturing",
  "jobWork",
  "payroll",
  "tcs",
  "aiScan",
  "portal",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type FirmFeatures = Record<FeatureKey, boolean>;

export const DEFAULT_FEATURES: FirmFeatures = Object.fromEntries(
  FEATURE_KEYS.map((key) => [key, false]),
) as FirmFeatures;

/** Names and one-line notes for the Features screen, in display order. */
export const FEATURE_INFO: Record<
  FeatureKey,
  { title: string; note: string; group: "Inventory" | "Accounting" | "People" }
> = {
  godowns: {
    title: "Multiple godowns",
    note: "Keep stock in more than one place and move it between them.",
    group: "Inventory",
  },
  serials: {
    title: "Serial / IMEI numbers",
    note: "Track each unit by its serial number on purchases, sales and returns.",
    group: "Inventory",
  },
  barcodes: {
    title: "Barcodes",
    note: "Barcodes on items, label sheets, and scanning with the camera on bills.",
    group: "Inventory",
  },
  manufacturing: {
    title: "Manufacturing",
    note: "Bills of materials and production entries that turn components into finished goods.",
    group: "Inventory",
  },
  jobWork: {
    title: "Job work",
    note: "Send material to job workers and receive it back; see stock held by them.",
    group: "Inventory",
  },
  payroll: {
    title: "Payroll",
    note: "Employees, monthly salary runs and payslips (no PF/ESI/PT).",
    group: "People",
  },
  tcs: {
    title: "TCS on sales",
    note: "Collect tax at source on sales where the law requires it.",
    group: "Accounting",
  },
  aiScan: {
    title: "AI bill scanning",
    note: "Photograph a purchase bill and the purchase form is filled in for you to check. Each scan is sent to Anthropic's Claude and has a small cost.",
    group: "Accounting",
  },
  portal: {
    title: "Customer and supplier portal",
    note: "Share a private link per party with their statement, open bills, PDFs and UPI pay.",
    group: "Accounting",
  },
};

/**
 * A firm's saved switches merged over the defaults; unknown keys are dropped,
 * so a newer server's extra switch never breaks an older app.
 */
export function firmFeatures(
  saved?: Partial<Record<string, unknown>> | null,
): FirmFeatures {
  const out = { ...DEFAULT_FEATURES };
  for (const key of FEATURE_KEYS) if (saved?.[key] === true) out[key] = true;
  return out;
}

export const featureOn = (
  features: Partial<Record<string, unknown>> | null | undefined,
  key: FeatureKey,
) => firmFeatures(features)[key];

/** The message used when a switched-off module is used anyway. */
export const featureOffMessage = (key: FeatureKey) =>
  `${FEATURE_INFO[key].title} is switched off. Turn it on in Settings → Features.`;

/** Thrown when a switched-off module is used; the API answers FEATURE_OFF (409). */
export class FeatureOffError extends Error {
  constructor(readonly key: FeatureKey) {
    super(featureOffMessage(key));
    this.name = "FeatureOffError";
  }
}
