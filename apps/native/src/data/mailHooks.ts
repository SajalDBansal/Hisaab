import type * as c from "@repo/contracts";
import {
  useServiceMutation as useMutation,
  useServiceQuery as useQuery,
} from "./scopedHooks";
import { useRefreshAll } from "./queries";

export const mailKeys = {
  mailbox: ["mailbox"] as const,
  messages: (kind?: string) => ["messages", kind ?? "all"] as const,
};

export function useMailbox() {
  return useQuery({
    queryKey: mailKeys.mailbox,
    queryFn: (s) => s.mailService.mailbox(),
  });
}

export function useMessages(kind?: c.MessageLogRow["kind"]) {
  return useQuery({
    queryKey: mailKeys.messages(kind),
    queryFn: (s) => s.mailService.messages(kind),
  });
}

export function useSaveMailbox() {
  const refreshAll = useRefreshAll();
  return useMutation({
    onSuccess: refreshAll,
    mutationFn: (s, v: { input: c.MailboxInput; version: number }) =>
      s.mailService.saveMailbox(v.input, v.version),
  });
}

export function useRemoveMailbox() {
  const refreshAll = useRefreshAll();
  return useMutation({
    onSuccess: refreshAll,
    mutationFn: (s, version: number) => s.mailService.removeMailbox(version),
  });
}

export function useTestMail() {
  const refreshAll = useRefreshAll();
  return useMutation({
    onSuccess: refreshAll,
    mutationFn: (s, to: string | undefined) => s.mailService.test(to),
  });
}

export function useSendMail() {
  const refreshAll = useRefreshAll();
  return useMutation({
    onSuccess: refreshAll,
    mutationFn: (
      s,
      v:
        | { kind: "voucher"; id: string; input: c.MailSendInput }
        | { kind: "statement"; id: string; input: c.StatementMailInput },
    ) =>
      v.kind === "voucher"
        ? s.mailService.emailVoucher(v.id, v.input)
        : s.mailService.emailStatement(v.id, v.input),
  });
}
