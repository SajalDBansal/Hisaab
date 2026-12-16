import { PortalLinkView } from "@repo/contracts";
import { can } from "@repo/core";
import type { Client } from "./client";
import { useData } from "./DataProvider";
import { useFeature } from "./queries";
import {
  useServiceMutation as useMutation,
  useServiceQuery as useQuery,
} from "./scopedHooks";
import type { Services } from "./services";
import { useQueryClient } from "@tanstack/react-query";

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

const service = (services: Services) => {
  if (!services.portalService)
    throw new Error(
      "Portal links need a connected account. Sign in to share them.",
    );
  return services.portalService;
};

/** Shown when the portal is switched on, to roles with the accounts right. */
export function usePortalOn() {
  const on = useFeature("portal");
  const { role } = useData();
  return on && !!role && can(role, "accounts");
}

export function usePortalLink(partyId: string) {
  return useQuery({
    queryKey: ["portal-link", partyId],
    queryFn: (services) => service(services).get(partyId),
  });
}

function useRefreshLink() {
  const client = useQueryClient();
  return () =>
    client.invalidateQueries({
      predicate: (q) => q.queryKey.includes("portal-link"),
    });
}

export function useMakePortalLink(partyId: string) {
  const refresh = useRefreshLink();
  return useMutation({
    mutationFn: (services, days: 7 | 30 | 90) =>
      service(services).make(partyId, days),
    onSuccess: refresh,
  });
}

export function useRevokePortalLink(partyId: string) {
  const refresh = useRefreshLink();
  return useMutation({
    mutationFn: (services) => service(services).revoke(partyId),
    onSuccess: refresh,
  });
}
