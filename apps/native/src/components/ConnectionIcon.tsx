import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { REQUIRE_LOGIN } from "@/auth/config";
import { useData } from "@/data/DataProvider";
import { colors } from "@/theme";
import { Icon } from "./Icon";

/** Always in the header: green online, grey offline (view only), spinning while the books catch up. */
export function ConnectionIcon() {
  const { online, catchingUp, replica } = useData();
  if (!REQUIRE_LOGIN) return null;
  const updating = online && (catchingUp || replica?.phase === "downloading");
  const label = !online
    ? "Offline - view only. Entries can't be added or changed."
    : updating
      ? "Updating your books"
      : "Online. Your books are up to date.";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => router.push("/settings/offline-books")}
      style={({ pressed }) => [
        styles.icon,
        pressed && { backgroundColor: colors.surfaceSoft },
      ]}
    >
      {updating ? (
        <ActivityIndicator size="small" color={colors.charcoal} />
      ) : (
        <Icon
          name={online ? "cloud" : "cloud-off"}
          size={18}
          color={online ? colors.get : colors.mute}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  icon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
});
