import { useState } from "react";
import { godownChoices, godownName, MAIN_GODOWN } from "@repo/core";
import { PickerSheet, SelectField, Txt } from "@/components";
import { useGodowns } from "@/data/godownHooks";
import { useFeature } from "@/data/queries";

/**
 * Pick a godown (doc 37, T32). Shows nothing while the godowns module is off,
 * so the form looks exactly as before. `undefined` is the main godown.
 */
export function GodownField({
  label = "Godown",
  value,
  onChange,
  note,
}: {
  label?: string;
  value?: string;
  onChange: (id: string | undefined) => void;
  note?: string;
}) {
  const on = useFeature("godowns");
  const godowns = useGodowns();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <>
      <SelectField
        label={label}
        value={godownName(godowns.data, value)}
        onPress={() => setOpen(true)}
      />
      {note ? (
        <Txt variant="caption" tone="body">
          {note}
        </Txt>
      ) : null}
      <PickerSheet
        visible={open}
        title={label}
        onClose={() => setOpen(false)}
        onSelect={(id) => {
          onChange(id === MAIN_GODOWN ? undefined : id);
          setOpen(false);
        }}
        options={godownChoices(godowns.data, value).map((g) => ({
          id: g.id,
          title: g.name,
        }))}
      />
    </>
  );
}
