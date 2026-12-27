import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  FEATURE_INFO,
  FEATURE_KEYS,
  can,
  type FeatureKey,
  type FirmFeatures,
} from "@repo/core";
import {
  Button,
  Card,
  Checkbox,
  Header,
  QueryView,
  Screen,
  Txt,
  showError,
} from "@/components";
import { useFeatures, useSaveFeatures } from "@/data/queries";
import { useData } from "@/data/DataProvider";
import { space } from "@/theme";

const GROUPS = ["Inventory", "Accounting", "People"] as const;

/**
 * Optional modules (doc 37, Phase 3). Everything starts off, so the app only
 * shows what the firm uses. Switching a module off hides it; saved data stays.
 */
export default function FeaturesScreen() {
  const saved = useFeatures();
  return (
    <Screen
      header={<Header title="Features" subtitle="Choose what your firm uses" />}
    >
      <QueryView query={saved}>{(s) => <Switches saved={s} />}</QueryView>
    </Screen>
  );
}

function Switches({
  saved,
}: {
  saved: { features: FirmFeatures; version: number };
}) {
  const { role } = useData();
  const canEdit = !!role && can(role, "settings");
  const save = useSaveFeatures();
  const [draft, setDraft] = useState(saved.features);
  useEffect(() => setDraft(saved.features), [saved.features]);
  const changed = FEATURE_KEYS.some((k) => draft[k] !== saved.features[k]);
  const toggle = (key: FeatureKey, on: boolean) =>
    setDraft((d) => ({ ...d, [key]: on }));
  return (
    <View style={{ gap: space.lg }}>
      {GROUPS.map((group) => {
        const keys = FEATURE_KEYS.filter(
          (k) => FEATURE_INFO[k].group === group,
        );
        if (!keys.length) return null;
        return (
          <Card key={group}>
            <View style={{ gap: space.md }}>
              <Txt variant="heading">{group}</Txt>
              {keys.map((key) => (
                <Checkbox
                  key={key}
                  label={FEATURE_INFO[key].title}
                  note={FEATURE_INFO[key].note}
                  checked={draft[key]}
                  onChange={canEdit ? (on) => toggle(key, on) : () => {}}
                />
              ))}
            </View>
          </Card>
        );
      })}
      <Txt variant="small" tone="body">
        Switching a feature off hides its screens and fields. Anything already
        saved is kept and comes back when you switch it on again.
      </Txt>
      {canEdit ? (
        <Button
          write
          label="Save"
          icon="check"
          variant="primary"
          block
          disabled={!changed}
          loading={save.isPending}
          onPress={async () => {
            try {
              await save.mutateAsync({
                features: draft,
                version: saved.version,
              });
            } catch (e) {
              showError("Couldn't save", e);
            }
          }}
        />
      ) : null}
    </View>
  );
}
