import { z } from "zod";
import { Employee, PayrollRun } from "@repo/contracts/src/payroll";
import type { payrollService } from "@repo/core";
import type { Client } from "./client";
import { matchVersion } from "./masterServices";

/** Payroll (doc 37, T48) against the API; same shapes as the demo. */
export function payrollServices(client: Client): typeof payrollService {
  const { request } = client;
  const runAction = (path: string, version: number, body: object = {}) =>
    request(path, PayrollRun, {
      method: "POST",
      body,
      headers: matchVersion(version),
    });
  return {
    employees: () => request("/payroll/employees", z.array(Employee)),
    saveEmployee: (input, id?: string, version?: number) =>
      id
        ? request(`/payroll/employees/${id}`, Employee, {
            method: "PUT",
            body: input,
            headers: matchVersion(version),
          })
        : request("/payroll/employees", Employee, { body: input }),
    runs: () => request("/payroll/runs", z.array(PayrollRun)),
    saveRun: (input, id?: string, version?: number) =>
      id
        ? request(`/payroll/runs/${id}`, PayrollRun, {
            method: "PUT",
            body: input,
            headers: matchVersion(version),
          })
        : request("/payroll/runs", PayrollRun, { body: input }),
    post: (id, version) => runAction(`/payroll/runs/${id}/post`, version),
    cancel: (id, version, reason) =>
      runAction(`/payroll/runs/${id}/cancel`, version, { reason }),
    pay: (id, version, input) =>
      runAction(`/payroll/runs/${id}/payments`, version, input),
    cancelPayment: (id, paymentId, version, reason) =>
      runAction(`/payroll/runs/${id}/payments/${paymentId}/cancel`, version, {
        reason,
      }),
  };
}
