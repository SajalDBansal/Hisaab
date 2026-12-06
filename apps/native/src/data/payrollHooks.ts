/** Payroll (doc 37, T48); only used while the module is on and for the accounts right. */
import type {
  EmployeeInput,
  PayrollPaymentInput,
  PayrollRunInput,
} from "@repo/core";
import { can } from "@repo/core";
import {
  useServiceQuery as useQuery,
  useServiceMutation as useMutation,
} from "./scopedHooks";
import { useFeature, useRefreshAll } from "./queries";
import { useData } from "./DataProvider";

/** Payroll is shown only when switched on and to roles with the accounts right. */
export function usePayrollOn() {
  const on = useFeature("payroll");
  const { role } = useData();
  return on && !!role && can(role, "accounts");
}

export function useEmployees() {
  const on = usePayrollOn();
  return useQuery({
    queryKey: ["payroll-employees"],
    queryFn: (services) => services.payrollService.employees(),
    enabled: on,
  });
}

export function usePayrollRuns() {
  const on = usePayrollOn();
  return useQuery({
    queryKey: ["payroll-runs"],
    queryFn: (services) => services.payrollService.runs(),
    enabled: on,
  });
}

export function useSaveEmployee() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      args: { input: EmployeeInput; id?: string; version?: number },
    ) =>
      services.payrollService.saveEmployee(args.input, args.id, args.version),
    onSuccess: refreshAll,
  });
}

export function useSaveRun() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      args: { input: PayrollRunInput; id?: string; version?: number },
    ) => services.payrollService.saveRun(args.input, args.id, args.version),
    onSuccess: refreshAll,
  });
}

/** Post, cancel, pay or cancel a payment: every run action refreshes the books. */
export function useRunAction() {
  const refreshAll = useRefreshAll();
  return useMutation({
    mutationFn: (
      services,
      args:
        | { kind: "post"; id: string; version: number }
        | { kind: "cancel"; id: string; version: number; reason: string }
        | {
            kind: "pay";
            id: string;
            version: number;
            input: PayrollPaymentInput;
          }
        | {
            kind: "cancel-payment";
            id: string;
            paymentId: string;
            version: number;
            reason: string;
          },
    ) => {
      const s = services.payrollService;
      switch (args.kind) {
        case "post":
          return s.post(args.id, args.version);
        case "cancel":
          return s.cancel(args.id, args.version, args.reason);
        case "pay":
          return s.pay(args.id, args.version, args.input);
        case "cancel-payment":
          return s.cancelPayment(
            args.id,
            args.paymentId,
            args.version,
            args.reason,
          );
      }
    },
    onSuccess: refreshAll,
  });
}
