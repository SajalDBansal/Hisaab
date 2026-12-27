import type { ReactNode } from "react";
import { Modal, Platform, View } from "react-native";
import { colors } from "@/theme";
import { useAuth } from "./AuthProvider";
import LockScreen from "./LockScreen";

/** Cover native books and block input/accessibility without unmounting their navigation. */
export function PrivacyBoundary({ children }: { children: ReactNode }) {
  const { status, locked, concealed } = useAuth();
  const hidden = status === "signedIn" && (locked || concealed);
  // Android can leave a Modal's window open when it closes within a moment of
  // opening, a blank screen until the app is reopened. There the brief cover is
  // only the blank page below (and blank sheets, KeyboardSpace); the PIN keeps its window.
  const covered = Platform.OS === "android" ? hidden && locked : hidden;
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flex: 1, opacity: hidden ? 0 : 1 }}
        pointerEvents={hidden ? "none" : "auto"}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      >
        {children}
      </View>
      <Modal
        visible={covered}
        animationType="none"
        presentationStyle="fullScreen"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => {}}
      >
        {concealed ? (
          <View
            style={{ flex: 1, backgroundColor: colors.canvas }}
            accessibilityLabel="Hisaab is hidden"
          />
        ) : (
          <LockScreen />
        )}
      </Modal>
    </View>
  );
}
