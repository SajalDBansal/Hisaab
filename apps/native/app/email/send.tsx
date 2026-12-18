import { router, useLocalSearchParams, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { MailAddress } from "@repo/contracts";
import { formatDate } from "@repo/core";
import {
  Button,
  FooterBar,
  Header,
  Notice,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
  showToast,
} from "@/components";
import { useMailbox, useSendMail } from "@/data/mailServices";
import { useParty, useVoucher } from "@/data/queries";
import { space } from "@/theme";

/**
 * Email a bill (sale, proforma, estimate, order…) or a party's statement as a
 * PDF from the firm's own mailbox (doc 37, T14). The worker makes the PDF and
 * sends it; the send log shows the outcome.
 */
export default function SendEmailScreen() {
  const p = useLocalSearchParams<{
    kind: "voucher" | "statement";
    id: string;
    from?: string;
    to?: string;
  }>();
  const box = useMailbox();
  const voucher = useVoucher(p.kind === "voucher" ? p.id : "");
  const partyId =
    p.kind === "voucher" ? (voucher.data?.voucher.partyId ?? "") : p.id;
  const party = useParty(partyId);
  const what =
    p.kind === "voucher"
      ? (voucher.data?.voucher.number ?? "")
      : `Statement ${p.from ? formatDate(p.from) : ""} to ${p.to ? formatDate(p.to) : ""}`;
  return (
    <Screen
      header={
        <Header
          close
          title="Email"
          subtitle={[what, party.data?.party.name].filter(Boolean).join(" · ")}
        />
      }
    >
      <QueryView query={box}>
        {(b) =>
          b.available && b.configured ? (
            <Compose
              kind={p.kind}
              id={p.id}
              from={p.from}
              to={p.to}
              prefill={party.data?.party.email ?? ""}
              sender={`${b.fromName} <${b.fromAddress}>`}
            />
          ) : (
            <View style={{ gap: space.lg }}>
              <Notice
                text={
                  b.available
                    ? "Set up your mailbox first: bills and statements go from your own email address."
                    : "Email from your own mailbox needs a saved firm on a server with email set up."
                }
              />
              {b.available ? (
                <Button
                  label="Set up email"
                  icon="mail"
                  variant="primary"
                  block
                  onPress={() => router.push("/settings/email" as Href)}
                />
              ) : null}
            </View>
          )
        }
      </QueryView>
    </Screen>
  );
}

function Compose(props: {
  kind: "voucher" | "statement";
  id: string;
  from?: string;
  to?: string;
  prefill: string;
  sender: string;
}) {
  const send = useSendMail();
  const [to, setTo] = useState(props.prefill);
  useEffect(() => {
    if (props.prefill) setTo((t) => t || props.prefill);
  }, [props.prefill]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const addresses = to
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);
  const toError = !addresses.length
    ? "Enter an email address."
    : addresses.length > 5
      ? "Send to at most 5 addresses."
      : addresses.find((a) => !MailAddress.safeParse(a).success)
        ? "Check the email addresses."
        : undefined;

  const submit = async () => {
    setShowErrors(true);
    if (toError) return;
    const input = {
      to: addresses,
      ...(subject.trim() ? { subject: subject.trim() } : {}),
      ...(message.trim() ? { message: message.trim() } : {}),
    };
    try {
      await send.mutateAsync(
        props.kind === "voucher"
          ? { kind: "voucher", id: props.id, input }
          : {
              kind: "statement",
              id: props.id,
              input: {
                ...input,
                periodFrom: props.from ?? "",
                periodTo: props.to ?? "",
              },
            },
      );
      showToast("Email queued. See the send log for delivery.");
      router.back();
    } catch (e) {
      showError("Couldn't send", e);
    }
  };

  return (
    <View style={{ gap: space.md }}>
      <Txt variant="small" tone="body">
        From {props.sender}. The PDF is attached.
      </Txt>
      <TextField
        label="To"
        value={to}
        onChangeText={setTo}
        keyboardType="email-address"
        autoCapitalize="none"
        placeholder="name@example.com (separate several with commas)"
        error={showErrors ? toError : undefined}
      />
      <TextField
        label="Subject (optional)"
        value={subject}
        onChangeText={setSubject}
        placeholder="Leave empty for the usual subject"
      />
      <TextField
        label="Message (optional)"
        value={message}
        onChangeText={setMessage}
        multiline
        placeholder="Leave empty for the usual message"
      />
      <FooterBar>
        <Button
          write
          label="Send email"
          icon="send"
          variant="primary"
          style={{ flex: 1 }}
          loading={send.isPending}
          onPress={submit}
        />
      </FooterBar>
    </View>
  );
}
