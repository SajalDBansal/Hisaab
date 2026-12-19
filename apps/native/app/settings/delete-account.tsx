import { AccountDeletion, type FirmSummary } from "@repo/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  Button,
  Card,
  FooterBar,
  Header,
  Notice,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
} from "@/components";
import { api } from "@/auth/api";
import { useAuth } from "@/auth/AuthProvider";
import { REQUIRE_LOGIN } from "@/auth/config";
import { confirmAction } from "@/data/confirm";
import { formatDate } from "@repo/core";
import { useSwitchFirm } from "@/data/queries";
import { space } from "@/theme";

/** Deletes the person's account and the firms they own, after a 30-day wait. */
export default function DeleteAccountScreen() {
  const auth = useAuth();
  const signedIn = REQUIRE_LOGIN && auth.status === "signedIn";
  const firms = useQuery({
    queryKey: ["me", "firms"],
    queryFn: () => api<FirmSummary[]>("/v1/firms"),
    enabled: signedIn,
  });
  const switchFirm = useSwitchFirm();
  const [password, setPassword] = useState("");
  const remove = useMutation({
    mutationFn: async () =>
      AccountDeletion.parse(
        await api("/v1/me/delete-account", { body: { password } }),
      ),
    onSuccess: ({ deleteAfter }) =>
      auth.endSession(
        `Your account will be deleted on ${formatDate(deleteAfter.slice(0, 10))}. To keep it, log in before then.`,
      ),
    onError: (e) => showError("Couldn't delete the account", e),
  });
  const openFirm = async (
    id: string,
    path: "/settings/backup" | "/settings/team",
  ) => {
    try {
      await switchFirm.mutateAsync(id);
      router.push(path);
    } catch (e) {
      showError("Couldn't open the firm", e);
    }
  };

  const header = <Header title="Delete my account" />;
  if (!signedIn)
    return (
      <Screen header={header}>
        <Notice
          tone="info"
          text="Login is switched off in this build, so there is no account to delete."
        />
      </Screen>
    );
  return (
    <Screen
      header={header}
      footer={
        <FooterBar>
          <Button
            write
            label="Delete my account"
            variant="danger"
            block
            loading={remove.isPending}
            // The list of firms must be seen first: they are deleted too.
            disabled={!password || !firms.data}
            onPress={() =>
              confirmAction(
                "Delete your account?",
                "You'll be logged out everywhere and your firms are locked at once. After 30 days everything is deleted and can't be brought back.",
                "Delete",
                () => remove.mutate(),
              )
            }
          />
        </FooterBar>
      }
    >
      <QueryView query={firms}>
        {(list) => {
          const owned = list.filter((f) => f.role === "owner");
          return (
            <View style={{ gap: space.lg }}>
              <Notice
                text={
                  owned.length
                    ? "Your login and the firms below are deleted for good after 30 days, with all their entries, documents and team access. Until then the firms are locked for everyone. Logging in again within 30 days cancels it."
                    : "Your login is deleted for good after 30 days. Logging in again before then cancels it."
                }
              />
              {owned.length ? (
                <View style={{ gap: space.sm }}>
                  <Txt variant="heading">Firms that will be deleted</Txt>
                  {owned.map((f) => (
                    <Card key={f.id} style={{ gap: space.sm }}>
                      <Txt variant="bodyStrong">{f.name}</Txt>
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: space.sm,
                        }}
                      >
                        <Button
                          label="Download books"
                          size="sm"
                          disabled={switchFirm.isPending}
                          onPress={() =>
                            void openFirm(f.id, "/settings/backup")
                          }
                        />
                        <Button
                          label="Hand over instead"
                          size="sm"
                          disabled={switchFirm.isPending}
                          onPress={() => void openFirm(f.id, "/settings/team")}
                        />
                      </View>
                    </Card>
                  ))}
                  <Txt variant="caption" tone="body">
                    You may have to keep business and GST records for several
                    years by law. Download them before you delete the account.
                  </Txt>
                </View>
              ) : null}
              <Txt variant="small" tone="body">
                Entries you made in other people&apos;s firms stay in their
                books, with your name in the change history.
              </Txt>
              <TextField
                label="Your password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
              />
            </View>
          );
        }}
      </QueryView>
    </Screen>
  );
}
