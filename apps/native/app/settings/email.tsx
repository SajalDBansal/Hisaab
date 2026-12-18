import { router, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { MailboxInput, type MailboxView } from "@repo/contracts";
import { MAIL_PASSWORD_AGAIN, can, mailServerChanged } from "@repo/core";
import {
  Button,
  Card,
  Header,
  Notice,
  QueryView,
  Screen,
  Segmented,
  TextField,
  Txt,
  showError,
  showToast,
} from "@/components";
import { useData } from "@/data/DataProvider";
import {
  useMailbox,
  useRemoveMailbox,
  useSaveMailbox,
  useTestMail,
} from "@/data/mailServices";
import { space } from "@/theme";

/**
 * Email from the firm's own mailbox over SMTP (doc 37, T14). The password is
 * sealed on the server and never shown again; leave it empty to keep it, unless
 * the server or user name changes.
 */
export default function EmailSettingsScreen() {
  const box = useMailbox();
  return (
    <Screen
      header={<Header title="Email" subtitle="Send from your own mailbox" />}
    >
      <QueryView query={box}>{(b) => <Form saved={b} />}</QueryView>
    </Screen>
  );
}

const PORTS = { starttls: 587, ssl: 465 } as const;

function Form({ saved }: { saved: MailboxView }) {
  const { role } = useData();
  const canEdit = !!role && can(role, "settings");
  const save = useSaveMailbox();
  const remove = useRemoveMailbox();
  const test = useTestMail();
  const blank = () => ({
    host: saved.host,
    port: String(saved.port),
    security: saved.security,
    username: saved.username,
    password: "",
    fromName: saved.fromName,
    fromAddress: saved.fromAddress,
    replyTo: saved.replyTo,
  });
  const [draft, setDraft] = useState(blank);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(blank()), [saved]);
  const [showErrors, setShowErrors] = useState(false);
  const set = (patch: Partial<typeof draft>) =>
    setDraft((d) => ({ ...d, ...patch }));

  const input = {
    host: draft.host.trim(),
    port: Number(draft.port),
    security: draft.security,
    username: draft.username.trim(),
    ...(draft.password ? { password: draft.password } : {}),
    fromName: draft.fromName.trim(),
    fromAddress: draft.fromAddress.trim(),
    replyTo: draft.replyTo.trim(),
  };
  const parsed = MailboxInput.safeParse(input);
  const errors: Record<string, string> = {};
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      errors[String(issue.path[0])] ??= issue.message;
  if (!saved.configured && !draft.password)
    errors.password = "Enter the mailbox password.";
  const keepsPassword = saved.passwordSet && !mailServerChanged(saved, input);
  if (saved.configured && !keepsPassword && !draft.password)
    errors.password = MAIL_PASSWORD_AGAIN;
  const err = (k: string) => (showErrors ? errors[k] : undefined);

  const submit = async () => {
    setShowErrors(true);
    if (Object.keys(errors).length || !parsed.success) return;
    try {
      await save.mutateAsync({ input: parsed.data, version: saved.version });
      showToast("Email settings saved");
    } catch (e) {
      showError("Couldn't save", e);
    }
  };

  if (!saved.available)
    return (
      <View style={{ gap: space.lg }}>
        <Notice text="Email from your own mailbox isn't available here yet. Sign in with a saved firm on a server that has email set up." />
        <LogButton />
      </View>
    );

  return (
    <View style={{ gap: space.lg }}>
      {!saved.configured ? (
        <Notice
          tone="info"
          text="Bills, statements and reminders go from your own address. Use your provider's SMTP details; for Gmail or Outlook, make an app password."
        />
      ) : null}
      <Card style={{ gap: space.md }}>
        <View
          pointerEvents={canEdit ? "auto" : "none"}
          style={{ gap: space.md }}
        >
          <Txt variant="heading">Mail server</Txt>
          <TextField
            label="SMTP server"
            value={draft.host}
            onChangeText={(host) => set({ host })}
            autoCapitalize="none"
            placeholder="e.g. smtp.zoho.in"
            error={err("host")}
          />
          <Segmented
            value={draft.security}
            onChange={(security) =>
              set({ security, port: String(PORTS[security]) })
            }
            options={[
              { value: "starttls", label: "STARTTLS" },
              { value: "ssl", label: "SSL/TLS" },
            ]}
          />
          <TextField
            label="Port"
            value={draft.port}
            onChangeText={(port) => set({ port: port.replace(/\D/g, "") })}
            keyboardType="number-pad"
            error={err("port")}
          />
          <TextField
            label="User name"
            value={draft.username}
            onChangeText={(username) => set({ username })}
            autoCapitalize="none"
            placeholder="Usually your email address"
            error={err("username")}
          />
          <TextField
            label={keepsPassword ? "Password (saved)" : "Password"}
            value={draft.password}
            onChangeText={(password) => set({ password })}
            secureTextEntry
            autoCapitalize="none"
            placeholder={
              keepsPassword ? "Leave empty to keep it" : "App password"
            }
            error={err("password")}
          />
        </View>
      </Card>
      <Card style={{ gap: space.md }}>
        <View
          pointerEvents={canEdit ? "auto" : "none"}
          style={{ gap: space.md }}
        >
          <Txt variant="heading">Sender</Txt>
          <TextField
            label="From name"
            value={draft.fromName}
            onChangeText={(fromName) => set({ fromName })}
            placeholder="Your business name"
            error={err("fromName")}
          />
          <TextField
            label="From address"
            value={draft.fromAddress}
            onChangeText={(fromAddress) => set({ fromAddress })}
            keyboardType="email-address"
            autoCapitalize="none"
            error={err("fromAddress")}
          />
          <TextField
            label="Reply-to (optional)"
            value={draft.replyTo}
            onChangeText={(replyTo) => set({ replyTo })}
            keyboardType="email-address"
            autoCapitalize="none"
            error={err("replyTo")}
          />
        </View>
      </Card>
      {canEdit ? (
        <Button
          write
          label="Save"
          icon="check"
          variant="primary"
          block
          loading={save.isPending}
          onPress={submit}
        />
      ) : null}
      {saved.configured && canEdit ? (
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button
            write
            label="Send test email"
            icon="send"
            style={{ flex: 1 }}
            loading={test.isPending}
            onPress={async () => {
              try {
                await test.mutateAsync(undefined);
                showToast("Test email sent to your login address");
              } catch (e) {
                showError("Test email failed", e);
              }
            }}
          />
          <Button
            write
            label="Remove"
            icon="trash-2"
            variant="danger"
            loading={remove.isPending}
            onPress={async () => {
              try {
                await remove.mutateAsync(saved.version);
                showToast("Mailbox removed");
              } catch (e) {
                showError("Couldn't remove", e);
              }
            }}
          />
        </View>
      ) : null}
      <LogButton />
    </View>
  );
}

function LogButton() {
  return (
    <Button
      label="Send log"
      icon="list"
      block
      onPress={() => router.push("/settings/email-log" as Href)}
    />
  );
}
