/** Godowns and stock transfers (doc 37, T32); only used while the module is on. */
import type { GodownInput, StockTransferInput } from "@repo/core";
import {
  useServiceQuery as useQuery,
  useServiceMutation as useMutation,
} from "./scopedHooks";
import { useFeature, useRefreshAll } from "./queries";

export function useGodowns() {
  const on = useFeature("godowns");
  return useQuery({
    queryKey: ["godowns"],
    queryFn: (services) => services.godownService.list(),
    enabled: on,
  });
}

export function useSaveGodown() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      args: { input: GodownInput; id?: string; version?: number },
    ) => services.godownService.save(args.input, args.id, args.version),
    onSuccess: refreshAll,
  });
}

export function useGodownStock(date?: string) {
  const on = useFeature("godowns");
  return useQuery({
    queryKey: ["godown-stock", date ?? ""],
    queryFn: (services) => services.godownService.stock(date),
    enabled: on,
  });
}

export function useStockTransfers() {
  const on = useFeature("godowns");
  return useQuery({
    queryKey: ["stock-transfers"],
    queryFn: (services) => services.godownService.transfers(),
    enabled: on,
  });
}

export function useStockTransfer() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (services, input: StockTransferInput) =>
      services.godownService.transfer(input),
    onSuccess: refreshAll,
  });
}

/** Serial-wise report (doc 37, T33). */
export function useSerialReport(search: string) {
  const on = useFeature("serials");
  return useQuery({
    queryKey: ["serial-report", search],
    queryFn: (services) => services.serialService.report(search || undefined),
    enabled: on,
  });
}
