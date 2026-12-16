import { DscList } from "@repo/contracts";
import type { Client } from "./client";
import {
  useServiceMutation as useMutation,
  useServiceQuery as useQuery,
} from "./scopedHooks";
import type { Services } from "./services";
import { useQueryClient } from "@tanstack/react-query";

/** Digital signature certificates (doc 37, T17); online only. */
export function dscServices({ request }: Client) {
  return {
    list: () => request("/settings/dsc", DscList),
    upload: (input: { file: string; password: string }) =>
      request("/settings/dsc", DscList, { method: "POST", body: input }),
    setActive: (id: string, active: boolean) =>
      request(`/settings/dsc/${id}/active`, DscList, {
        method: "PUT",
        body: { active },
      }),
    remove: (id: string) =>
      request(`/settings/dsc/${id}`, DscList, { method: "DELETE" }),
  };
}
export type DscService = ReturnType<typeof dscServices>;

const service = (services: Services) => {
  if (!services.dscService)
    throw new Error("Digital signatures need a connected account.");
  return services.dscService;
};

export function useDscList(enabled: boolean) {
  return useQuery({
    queryKey: ["dsc"],
    queryFn: (services) => service(services).list(),
    enabled,
  });
}

function useDscMutation<V>(run: (s: DscService, input: V) => Promise<DscList>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (services, input: V) => run(service(services), input),
    onSuccess: () =>
      client.invalidateQueries({
        predicate: (q) => q.queryKey.includes("dsc"),
      }),
  });
}

export const useUploadDsc = () =>
  useDscMutation((s, input: { file: string; password: string }) =>
    s.upload(input),
  );
export const useSetDscActive = () =>
  useDscMutation((s, input: { id: string; active: boolean }) =>
    s.setActive(input.id, input.active),
  );
export const useRemoveDsc = () =>
  useDscMutation((s, id: string) => s.remove(id));
