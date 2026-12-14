import { View } from "react-native";
import type { MessageLogRow } from "@repo/contracts";
import { MAIL_ERROR_TEXT, type MailErrorCategory } from "@repo/core";
import { Badge, EmptyState, ListRow, QueryView, Txt } from "@/components";
import { useMessages } from "@/data/mailServices";

const STATUS: Record<
  MessageLogRow["status"],
  { label: string; tone: "neutral" | "ok" | "warn" | "bad" }
> = {
  queued: { label: "Queued", tone: "neutral" },
  retrying: { label: "Retrying", tone: "warn" },
  sent: { label: "Sent", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
};

const KIND: Record<MessageLogRow["kind"], string> = {
  voucher: "Bill",
  statement: "Statement",
  reminder: "Reminder",
  test: "Test",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const problem = (category: string | null) =>
  category
    ? (MAIL_ERROR_TEXT[category as MailErrorCategory] ?? "Not sent.")
    : undefined;

/** The send log (doc 37, T14) and the reminder log (T64): newest first. */
export function MessageLog({ kind }: { kind?: MessageLogRow["kind"] }) {
  const messages = useMessages(kind);
  return (
    <QueryView query={messages}>
      {(rows) =>
        rows.length === 0 ? (
          <EmptyState
            icon="inbox"
            title="Nothing sent yet"
            message={
              kind === "reminder"
                ? "Reminders sent by email or WhatsApp show here."
                : "Emails sent from your mailbox show here."
            }
          />
        ) : (
          <View>
            {rows.map((m, i) => (
              <ListRow
                key={m.id}
                title={m.partyName ?? m.recipient}
                subtitle={
                  <View style={{ gap: 4 }}>
                    <Txt variant="small" tone="body" numberOfLines={1}>
                      {m.channel === "whatsapp"
                        ? "WhatsApp"
                        : `${KIND[m.kind]} · ${m.recipient}`}
                    </Txt>
                    {m.subject && m.channel === "email" ? (
                      <Txt variant="caption" tone="body" numberOfLines={1}>
                        {m.subject}
                      </Txt>
                    ) : null}
                    {m.status !== "sent" && problem(m.errorCategory) ? (
                      <Txt variant="caption" tone="give">
                        {problem(m.errorCategory)}
                      </Txt>
                    ) : null}
                  </View>
                }
                right={
                  <View style={{ alignItems: "flex-end", gap: 4 }}>
                    <Badge
                      label={STATUS[m.status].label}
                      tone={STATUS[m.status].tone}
                    />
                    <Txt variant="caption" tone="body">
                      {when(m.sentAt ?? m.createdAt)}
                    </Txt>
                  </View>
                }
                last={i === rows.length - 1}
              />
            ))}
          </View>
        )
      }
    </QueryView>
  );
}
