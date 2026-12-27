import { KeyboardAvoidingView, Platform } from "react-native";
import { useAuth } from "@/auth/AuthProvider";

/**
 * Keeps what's inside above the keyboard. Android shrinks the window by
 * itself; iPhones draw the keyboard over it. Sheets go blank while the app is
 * in the background, like the screens behind them (PrivacyBoundary).
 */
export function KeyboardSpace({ children }: { children: React.ReactNode }) {
  const { concealed } = useAuth();
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, opacity: concealed ? 0 : 1 }}
    >
      {children}
    </KeyboardAvoidingView>
  );
}
