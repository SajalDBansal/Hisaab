/** Manufacturing (doc 37, T40); only used while the module is on. */
import type { BomInput, ProductionInput } from "@repo/core";
import {
  useServiceQuery as useQuery,
  useServiceMutation as useMutation,
} from "./scopedHooks";
import { useFeature, useRefreshAll } from "./queries";

export function useBoms() {
  const on = useFeature("manufacturing");
  return useQuery({
    queryKey: ["boms"],
    queryFn: (services) => services.manufacturingService.boms(),
    enabled: on,
  });
}

export function useSaveBom() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      args: { input: BomInput; id?: string; version?: number },
    ) =>
      services.manufacturingService.saveBom(args.input, args.id, args.version),
    onSuccess: refreshAll,
  });
}

export function useBomCost(id?: string) {
  const on = useFeature("manufacturing");
  return useQuery({
    queryKey: ["bom-cost", id ?? ""],
    queryFn: (services) => services.manufacturingService.costSheet(id!),
    enabled: on && !!id,
  });
}

export function useProductions() {
  const on = useFeature("manufacturing");
  return useQuery({
    queryKey: ["productions"],
    queryFn: (services) => services.manufacturingService.productions(),
    enabled: on,
  });
}

export function useProduce() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (services, input: ProductionInput) =>
      services.manufacturingService.produce(input),
    onSuccess: refreshAll,
  });
}
