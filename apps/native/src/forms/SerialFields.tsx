import { useState } from "react";
import { View } from "react-native";
import { parseSerials } from "@repo/core";
import { Chip, TextField, Txt } from "@/components";
import { space } from "@/theme";

/**
 * Serial / IMEI numbers bought (doc 37, T33): typed or scanned, one per line
 * or separated by commas. The line's quantity follows the count.
 */
export function SerialInput({
  value,
  onChange,
}: {
  value: string[];
  onChange: (serials: string[]) => void;
}) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <View style={{ gap: 4 }}>
      <TextField
        label={`Serial / IMEI numbers (${value.length})`}
        value={text}
        multiline
        placeholder="One per unit: a new line or a comma between them"
        onChangeText={(t) => {
          setText(t);
          onChange(parseSerials(t));
        }}
      />
    </View>
  );
}

/**
 * Pick the serials sold, returned or moved (doc 37, T33) from those in stock
 * (or on the bill). The line's quantity follows the count.
 */
export function SerialPicker({
  available,
  value,
  onChange,
  label = "Serial / IMEI numbers",
}: {
  available: string[];
  value: string[];
  onChange: (serials: string[]) => void;
  label?: string;
}) {
  const [filter, setFilter] = useState("");
  const all = [...new Set([...value, ...available])];
  const shown = all.filter((s) =>
    s.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <View style={{ gap: space.xs }}>
      <Txt variant="label" tone="charcoal">
        {`${label} · ${value.length} picked`}
      </Txt>
      {all.length > 8 ? (
        <TextField
          label="Find a serial"
          value={filter}
          onChangeText={setFilter}
          placeholder="Type part of the number"
        />
      ) : null}
      {shown.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
          {shown.slice(0, 60).map((serial) => (
            <Chip
              key={serial}
              label={serial}
              selected={value.includes(serial)}
              onPress={() =>
                onChange(
                  value.includes(serial)
                    ? value.filter((s) => s !== serial)
                    : [...value, serial],
                )
              }
            />
          ))}
        </View>
      ) : (
        <Txt variant="caption" tone="body">
          No serial numbers in stock here.
        </Txt>
      )}
    </View>
  );
}
