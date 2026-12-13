/** Manufacturing (doc 37, T40); only used while the module is on. */
import type {
  BomInput,
  JobWorkMoveInput,
  JobWorkOrderInput,
  ProductionInput,
} from "@repo/core";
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

/** Job work (doc 37, T41). */
export function useJobWorkOrders() {
  const on = useFeature("jobWork");
  return useQuery({
    queryKey: ["job-work-orders"],
    queryFn: (services) => services.jobWorkService.orders(),
    enabled: on,
  });
}

export function useJobWorkStock() {
  const on = useFeature("jobWork");
  return useQuery({
    queryKey: ["job-work-stock"],
    queryFn: (services) => services.jobWorkService.stock(),
    enabled: on,
  });
}

export function useJobWorkEntry() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      input: ({ kind: "order" } & JobWorkOrderInput) | JobWorkMoveInput,
    ) =>
      input.kind === "order"
        ? services.jobWorkService.order(input)
        : services.jobWorkService.move(input),
    onSuccess: refreshAll,
  });
}
