import type { DscList } from "@repo/contracts";
import type { DscService } from "./dscServices";
import {
  useServiceMutation as useMutation,
  useServiceQuery as useQuery,
} from "./scopedHooks";
import type { Services } from "./services";
import { useQueryClient } from "@tanstack/react-query";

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
