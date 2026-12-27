import { PortalLinkView } from "@repo/contracts";
import type { Client } from "./client";

/** Customer/vendor portal links (doc 37, T15); online only, so no demo version. */
export function portalServices({ request }: Client) {
  const path = (partyId: string) => `/parties/${partyId}/portal-link`;
  return {
    get: (partyId: string) => request(path(partyId), PortalLinkView),
    make: (partyId: string, days: 7 | 30 | 90) =>
      request(path(partyId), PortalLinkView, {
        method: "POST",
        body: { days },
      }),
    revoke: (partyId: string) =>
      request(path(partyId), PortalLinkView, { method: "DELETE" }),
  };
}
export type PortalService = ReturnType<typeof portalServices>;
