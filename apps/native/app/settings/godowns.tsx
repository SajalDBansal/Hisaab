import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { can, MAIN_GODOWN_NAME, type Godown } from "@repo/core";
import {
  Button,
  Checkbox,
  Header,
  ListRow,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
} from "@/components";
import { useGodowns, useSaveGodown } from "@/data/godownHooks";
import { useData } from "@/data/DataProvider";
import { useFeature } from "@/data/queries";
import { space } from "@/theme";

/** Godowns (doc 37, T32): places stock is kept besides the main godown. */
export default function GodownsScreen() {
  const on = useFeature("godowns");
  const query = useGodowns();
  const { role } = useData();
  const canEdit = !!role && can(role, "settings");
  const [editing, setEditing] = useState<{ row?: Godown } | undefined>();
  return (
    <Screen
      header={
        <Header close title="Godowns" subtitle="Where your stock is kept" />
      }
    >
      {!on ? (
        <Txt tone="body">
          Godowns are switched off. Turn them on in Settings → Features.
        </Txt>
      ) : (
        <>
          {editing ? (
            <GodownEditor
              key={editing.row?.id ?? "new"}
              original={editing.row}
              done={() => setEditing(undefined)}
            />
          ) : null}
          <QueryView query={query}>
            {(rows) => (
              <View style={{ gap: space.sm }}>
                <ListRow
                  title={MAIN_GODOWN_NAME}
                  subtitle="Built in: opening stock and bills without a godown"
                  last={rows.length === 0}
                />
                {rows.map((row, i) => (
                  <ListRow
                    key={row.id}
                    title={row.name}
                    subtitle={[row.address, row.active ? "" : "Switched off"]
                      .filter(Boolean)
                      .join(" · ")}
                    last={i === rows.length - 1}
                    chevron={canEdit}
                    onPress={canEdit ? () => setEditing({ row }) : undefined}
                  />
                ))}
                {canEdit && !editing ? (
                  <Button
                    label="Add a godown"
                    icon="plus"
                    size="sm"
                    onPress={() => setEditing({})}
                  />
                ) : null}
                <Button
                  label="Stock in godowns and transfers"
                  icon="package"
                  size="sm"
                  onPress={() => router.push("/inventory/godowns")}
                />
                <Txt variant="caption" tone="body">
                  Pick the godown on purchases (where goods go in), sales and
                  challans (where they leave from) and returns. Sales take the
                  oldest stock in that godown first. Move stock between godowns
                  with a stock transfer; it moves at cost and posts nothing to
                  the accounts. Switch a godown off instead of removing it: it
                  takes no new stock, its stock can still move out. Godowns can
                  be switched off in Features only once all stock is back in the
                  main godown.
                </Txt>
              </View>
            )}
          </QueryView>
        </>
      )}
    </Screen>
  );
}

function GodownEditor({
  original,
  done,
}: {
  original?: Godown;
  done: () => void;
}) {
  const [name, setName] = useState(original?.name ?? "");
  const [address, setAddress] = useState(original?.address ?? "");
  const [active, setActive] = useState(original?.active ?? true);
  const save = useSaveGodown();
  const submit = async () => {
    if (!name.trim()) return showError("Couldn't save", "Name the godown.");
    try {
      await save.mutateAsync({
        input: {
          name: name.trim(),
          address: address.trim() || undefined,
          active,
        },
        id: original?.id,
        version: original?.version,
      });
      done();
    } catch (error) {
      showError("Couldn't save the godown", error);
    }
  };
  return (
    <View style={{ gap: space.md }}>
      <Txt variant="heading">
        {original ? `Edit ${original.name}` : "New godown"}
      </Txt>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        maxLength={60}
      />
      <TextField
        label="Address (optional)"
        value={address}
        onChangeText={setAddress}
        maxLength={300}
      />
      <Checkbox
        label="Active"
        note="Switched off: takes no new stock; its stock can still move out."
        checked={active}
        onChange={setActive}
      />
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Button
          write
          label="Save"
          icon="check"
          variant="primary"
          loading={save.isPending}
          onPress={() => void submit()}
        />
        <Button label="Cancel" onPress={done} />
      </View>
    </View>
  );
}
