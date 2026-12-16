import { useState } from "react";
import { View } from "react-native";
import type { MessageLogRow } from "@repo/contracts";
import { Chip, ChipRow, Header, Screen } from "@/components";
import { MessageLog } from "@/forms/MessageLog";
import { space } from "@/theme";

const FILTERS: { id?: MessageLogRow["kind"]; label: string }[] = [
  { label: "All" },
  { id: "voucher", label: "Bills" },
  { id: "statement", label: "Statements" },
  { id: "reminder", label: "Reminders" },
  { id: "test", label: "Tests" },
];

/** Send log (doc 37, T14): every email from the firm's mailbox and its outcome. */
export default function EmailLogScreen() {
  const [kind, setKind] = useState<MessageLogRow["kind"]>();
  return (
    <Screen
      header={<Header title="Send log" subtitle="Emails and reminders" />}
    >
      <View style={{ gap: space.md }}>
        <ChipRow>
          {FILTERS.map((f) => (
            <Chip
              key={f.label}
              label={f.label}
              selected={kind === f.id}
              onPress={() => setKind(f.id)}
            />
          ))}
        </ChipRow>
        <MessageLog kind={kind} />
      </View>
    </Screen>
  );
}
