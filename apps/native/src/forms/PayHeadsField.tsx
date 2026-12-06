/** Earning or deduction heads with monthly amounts (doc 37, T48). */
import { View } from "react-native";
import { SALARY_TDS } from "@repo/core";
import {
  AmountField,
  Button,
  Chip,
  ChipRow,
  IconButton,
  TextField,
  Txt,
} from "@/components";
import { useAccountMasters } from "@/data/queries";
import { space } from "@/theme";

/** A head as typed: the amount stays text until saved. */
export type HeadRow = { head: string; amount: string; account?: string };

export const toRows = (
  rows: { head: string; amount: number; account?: string }[] = [],
): HeadRow[] =>
  rows.map((r) => ({
    ...r,
    amount: r.amount ? (r.amount / 100).toFixed(2) : "",
  }));

/** Rows to paise; blank heads are dropped. Throws on a bad amount. */
export function fromRows(rows: HeadRow[]) {
  return rows
    .filter((r) => r.head.trim())
    .map((r) => {
      const value = r.amount.trim() ? Number(r.amount) : 0;
      if (!Number.isFinite(value) || value < 0)
        throw new Error(`Enter a valid amount for ${r.head}.`);
      return {
        head: r.head.trim(),
        amount: Math.round(value * 100),
        ...(r.account ? { account: r.account } : {}),
      };
    });
}

export function PayHeadsField({
  title,
  rows,
  onChange,
  deductions,
  placeholder,
}: {
  title: string;
  rows: HeadRow[];
  onChange: (rows: HeadRow[]) => void;
  /** Deductions also say where the amount is owed. */
  deductions?: boolean;
  placeholder: string;
}) {
  const accounts = useAccountMasters();
  const advances = (accounts.data ?? []).filter(
    (a) => a.group === "Loans & Advances (Asset)",
  );
  const set = (i: number, patch: Partial<HeadRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="label">{title}</Txt>
      {rows.map((row, i) => (
        <View key={i} style={{ gap: space.xs }}>
          <View
            style={{
              flexDirection: "row",
              gap: space.sm,
              alignItems: "flex-end",
            }}
          >
            <View style={{ flex: 1.3 }}>
              <TextField
                label="Head"
                hideLabel
                placeholder={placeholder}
                value={row.head}
                onChangeText={(head) => set(i, { head })}
                maxLength={40}
              />
            </View>
            <View style={{ flex: 1 }}>
              <AmountField
                label="Amount"
                value={row.amount}
                onChangeText={(amount) => set(i, { amount })}
              />
            </View>
            <IconButton
              icon="x"
              label={`Remove ${row.head || "head"}`}
              onPress={() => onChange(rows.filter((_, j) => j !== i))}
            />
          </View>
          {deductions ? (
            <ChipRow>
              <Chip
                label="Payable"
                selected={!row.account}
                onPress={() => set(i, { account: undefined })}
              />
              <Chip
                label="TDS u/s 192"
                selected={row.account === SALARY_TDS}
                onPress={() => set(i, { account: SALARY_TDS })}
              />
              {advances.map((a) => (
                <Chip
                  key={a.id}
                  label={a.name}
                  selected={row.account === `account:${a.id}`}
                  onPress={() => set(i, { account: `account:${a.id}` })}
                />
              ))}
            </ChipRow>
          ) : null}
        </View>
      ))}
      <Button
        label={`Add ${deductions ? "a deduction" : "a head"}`}
        icon="plus"
        size="sm"
        onPress={() => onChange([...rows, { head: "", amount: "" }])}
      />
    </View>
  );
}
