import { KeyboardAvoidingView, Platform } from "react-native";

/**
 * Keeps what's inside above the keyboard. Android shrinks the window by
 * itself; iPhones draw the keyboard over it.
 */
export function KeyboardSpace({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1 }}
    >
      {children}
    </KeyboardAvoidingView>
  );
}
