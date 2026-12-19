import { can, canSeeCosts, PERMISSIONS, today, type Role } from "@repo/core";
import { demoServices, type Services } from "@/data/services";
import { OfflineWriteError } from "@/data/offlineOperation";

// Offline, screens read the books on the phone through the same core services
// the demo uses (the caller installs the books with setReplicaBooks). Nothing
// can be created or changed offline: every write is refused with the usual
// "you need to be online" message, before it touches anything.

// A whole verb only: movementPage, transfers, cancelled and settings are reads.
const WRITE =
  /^(create|update|cancel|remove|delete|allocate|invite|transfer|mark|set|save|add|post|close|approve|restore|reverse|import|apply|record|upload|switchTo|send|convert|fulfil|clear|reset|confirm|attach|reconcile|enable|disable|move|split|link|unlink|reopen|change)(?=[A-Z]|$)/;

function readOnly<T extends object>(service: T): T {
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      if (typeof prop === "string" && WRITE.test(prop))
        return () => Promise.reject(new OfflineWriteError());
      return (value as (...args: unknown[]) => unknown).bind(target);
    },
  });
}

const needsConnection = () =>
  Promise.reject(new Error("This screen needs a connection."));

/** Every screen's reads, answered from the phone; writes refused. */
export function localServices(role: Role): Services {
  const services: Record<string, unknown> = {};
  for (const [name, service] of Object.entries(demoServices))
    services[name] = readOnly(service as object);
  // The open firm as the server describes it: with this user's role and rights.
  const firms = demoServices.firmService;
  services.firmService = readOnly({
    ...firms,
    getCurrent: async () => ({
      ...(await firms.getCurrent()),
      role,
      permissions: PERMISSIONS.map((p) => p.key).filter((key) =>
        can(role, key),
      ),
    }),
  });
  // Same rights as the server's dashboard: no stock value without cost rights.
  const reports = demoServices.reportService;
  services.reportService = readOnly({
    ...reports,
    dashboard: (tax?: Parameters<typeof reports.dashboard>[0]) =>
      reports.dashboard(tax, { costs: canSeeCosts(role) }),
    // Same rights as the server: the accounts right and costs (doc 37, T66).
    tallyXml: (input: Parameters<typeof reports.tallyXml>[0]) =>
      reports.tallyXml(input, role),
  });
  // Kept on the server only.
  services.bookControlService = {
    get: needsConnection,
    history: needsConnection,
    update: needsConnection,
    allocations: needsConnection,
    allocate: needsConnection,
    yearEnd: needsConnection,
    closeYear: needsConnection,
  };
  services.backupService = {
    ...readOnly(demoServices.backupService),
    previewRestore: needsConnection,
    restoreNewFirm: needsConnection,
    recovery: needsConnection,
  };
  return services as unknown as Services;
}

/** Book reads the phone answers, online or offline. */
const PHONE_READS: Record<string, string[]> = {
  partyService: ["list", "page", "get", "items", "itemRates"],
  itemService: ["lots", "list", "page", "get", "parties", "movementPage"],
  ledgerService: ["listCashAndBank", "statement", "statementPage"],
  voucherService: [
    "list",
    "get",
    "listInvoices",
    "listOrders",
    "page",
    "invoicePage",
    "orderPage",
    "returnable",
  ],
  accountService: [
    "list",
    "chart",
    "trialBalance",
    "finalAccounts",
    "statement",
    "statementPage",
    "pickable",
  ],
  reportService: [
    "dashboard",
    "outstanding",
    "tradeSummary",
    "expenses",
    "stock",
    "tallyXml",
  ],
  gstService: ["months", "gstr1", "gstr1Json", "gstr3b", "compositionQuarters"],
  unitService: ["list"],
  settingsService: ["invoice"],
  firmService: ["getCurrent"],
};

/**
 * Saves wait here while the phone is offline or catching up after it
 * reconnects: an entry is made only once the phone shows the latest books.
 */
export interface SaveGate {
  /** Resolves when saving is allowed; rejects offline. */
  ready(): Promise<void>;
  /** After a save: bring the phone's books up to date (never throws). */
  saved(): Promise<void>;
}

function gatedSaves<T extends object>(service: T, gate: SaveGate): T {
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      const call = value as (...args: unknown[]) => unknown;
      if (typeof prop === "string" && WRITE.test(prop))
        return async (...args: unknown[]) => {
          await gate.ready();
          const result = await call.apply(target, args);
          // The screens refresh when the save returns; by then the phone
          // holds what was saved.
          await gate.saved();
          return result;
        };
      return call.bind(target);
    },
  });
}

type Read = (...args: unknown[]) => Promise<unknown>;

/** Answers worth keeping at once; a fresh copy of the books starts over. */
const REMEMBERED = 60;

/**
 * Screens ask again every half minute, on return to the app and after every
 * save. Until the books, the date or the role's rights change the answer is the
 * same, and a phone takes seconds to work out the totals of a busy firm.
 */
function rememberReads(books: () => object | null, role: Role) {
  let from: object | null = null;
  let day = "";
  const answers = new Map<string, Promise<unknown>>();
  return (name: string, read: Read): Read =>
    (...args) => {
      const current = books();
      if (!current) return read(...args);
      if (current !== from || day !== today()) {
        answers.clear();
        from = current;
        day = today();
      }
      const rights = PERMISSIONS.filter((p) => can(role, p.key)).map(
        (p) => p.key,
      );
      const key = JSON.stringify([name, args, rights]);
      let answer = answers.get(key);
      if (!answer) {
        if (answers.size >= REMEMBERED) answers.clear();
        answer = read(...args);
        answers.set(key, answer);
        answer.catch(() => answers.delete(key));
      }
      return answer;
    };
}

/**
 * The firm's book screens read the phone (instant, the same online and
 * offline); numbering, documents, the edit log and every save go to the
 * server. The phone's books are updated from the server after each save.
 */
export function phoneFirstServices(
  remote: Services,
  role: Role,
  gate: SaveGate,
  books: () => object | null = () => null,
): Services {
  const remember = rememberReads(books, role);
  const local = localServices(role) as unknown as Record<string, object>;
  const services: Record<string, unknown> = {};
  for (const [name, service] of Object.entries(remote)) {
    if (!service || typeof service !== "object") {
      services[name] = service;
      continue;
    }
    const reads = PHONE_READS[name] ?? [];
    const phone = local[name] as Record<string, unknown> | undefined;
    const merged: Record<string, unknown> = { ...service };
    for (const method of reads)
      if (phone && typeof phone[method] === "function")
        merged[method] = remember(`${name}.${method}`, phone[method] as Read);
    services[name] = gatedSaves(merged, gate);
  }
  return services as unknown as Services;
}
