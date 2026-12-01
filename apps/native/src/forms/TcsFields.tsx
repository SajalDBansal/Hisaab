import { View } from "react-native";
import { activeSections, formatINR, type TaxSection } from "@repo/core";
import { Chip, ChipRow, TextField, Txt } from "@/components";
import { space } from "@/theme";

/**
 * TCS on a sale (doc 37, T28): pick a TCS section from the firm's master (or
 * none) and the rate; the amount is added after GST.
 */
export function TcsFields({
  sections,
  section,
  onSection,
  rateText,
  onRateText,
  amount,
}: {
  sections: TaxSection[];
  section: string;
  onSection: (section: string, rate?: number) => void;
  rateText: string;
  onRateText: (text: string) => void;
  amount: number;
}) {
  const options = activeSections(sections, "tcs");
  // A section saved on the bill stays shown even if switched off since.
  const savedOnly = !!section && !options.some((s) => s.section === section);
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="heading">TCS</Txt>
      <ChipRow>
        <Chip
          label="No TCS"
          selected={!section}
          onPress={() => onSection("")}
        />
        {options.map((s) => (
          <Chip
            key={s.section}
            label={`${s.section} · ${s.label}`}
            selected={section === s.section}
            onPress={() => onSection(s.section, s.rate)}
          />
        ))}
        {savedOnly ? (
          <Chip label={section} selected onPress={() => onSection(section)} />
        ) : null}
      </ChipRow>
      {section ? (
        <View
          style={{
            flexDirection: "row",
            gap: space.md,
            alignItems: "flex-end",
          }}
        >
          <View style={{ width: 120 }}>
            <TextField
              label="Rate %"
              value={rateText}
              keyboardType="decimal-pad"
              onChangeText={(t) => onRateText(t.replace(/[^0-9.]/g, ""))}
            />
          </View>
          <View style={{ flex: 1, paddingBottom: 12 }}>
            <Txt variant="small" tone="body">
              TCS on the bill total, after GST
            </Txt>
            <Txt variant="bodyStrong">{formatINR(amount)}</Txt>
          </View>
        </View>
      ) : null}
    </View>
  );
}
