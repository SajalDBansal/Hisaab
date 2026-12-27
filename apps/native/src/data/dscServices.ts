import { DscList } from "@repo/contracts";
import type { Client } from "./client";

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
