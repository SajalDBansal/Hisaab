import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import {
  DEFAULT_PORTAL_LINK_DAYS,
  PORTAL_LINK_DAYS,
  formatDate,
  today,
  type Party,
} from "@repo/core";
import {
  Button,
  Card,
  Chip,
  ChipRow,
  Header,
  KeyValue,
  Notice,
  QueryView,
  Screen,
  Txt,
  showError,
  showToast,
} from "@/components";
import { useParty } from "@/data/queries";
import { confirmAction } from "@/data/confirm";
import { whatsappText } from "@/data/whatsapp";
import {
  useMakePortalLink,
  usePortalLink,
  usePortalOn,
  useRevokePortalLink,
} from "@/data/portalServices";
import { useData } from "@/data/DataProvider";
import { space } from "@/theme";

/**
 * Customer/vendor portal link for one party (doc 37, T15): a private, expiring
 * link to the party's statement, open bills, PDFs and UPI pay, shared by copy
 * or WhatsApp. Making a new link ends the old one; revoke ends it now.
 */
export default function PartyPortalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const party = useParty(id);
  const on = usePortalOn();
  const { services } = useData();
  return (
    <Screen
      header={<Header title="Portal link" subtitle="Share their account" />}
    >
      {!services.portalService ? (
        <Notice text="Portal links need a connected account. Sign in to share them." />
      ) : !on ? (
        <Notice text="The customer and supplier portal is switched off. Turn it on in Settings → Features." />
      ) : (
        <QueryView query={party}>{(p) => <Portal party={p.party} />}</QueryView>
      )}
    </Screen>
  );
}

const when = (iso: string) => formatDate(iso.slice(0, 10) as never);

function Portal({ party }: { party: Party }) {
  const link = usePortalLink(party.id);
  const make = useMakePortalLink(party.id);
  const revoke = useRevokePortalLink(party.id);
  const [days, setDays] = useState<7 | 30 | 90>(DEFAULT_PORTAL_LINK_DAYS);
  const message = (url: string) =>
    `${party.name}, see your account with us, open bills and pay by UPI: ${url}`;
  const copy = async (url: string) => {
    try {
      if (Platform.OS === "web" && globalThis.navigator?.clipboard) {
        await globalThis.navigator.clipboard.writeText(url);
        showToast("Link copied");
      } else await Share.share({ message: message(url) });
    } catch (e) {
      showError("Couldn't copy", e);
    }
  };
  const makeLink = async () => {
    try {
      await make.mutateAsync(days);
    } catch (e) {
      showError("Couldn't make the link", e);
    }
  };
  return (
    <QueryView query={link}>
      {(view) => (
        <View style={{ gap: space.md }}>
          <Txt variant="heading">{party.name}</Txt>
          <Txt tone="body">
            Anyone with the link sees {party.name}&apos;s statement, open bills
            and bill PDFs, and can pay by UPI. No sign-in is needed, so share it
            only with them.
          </Txt>
          {view.link ? (
            <Card>
              <View style={{ gap: space.sm }}>
                <Txt variant="mono" selectable>
                  {view.link.url}
                </Txt>
                <KeyValue
                  label="Works until"
                  value={when(view.link.expiresAt)}
                />
                <KeyValue
                  label="Opened"
                  value={
                    view.link.views
                      ? `${view.link.views} time${view.link.views === 1 ? "" : "s"}, last ${when(view.link.lastViewedAt ?? today())}${view.link.lastViewedIp ? ` from ${view.link.lastViewedIp}` : ""}`
                      : "Not yet"
                  }
                />
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <Button
                    label="WhatsApp"
                    icon="message-circle"
                    variant="primary"
                    style={{ flex: 1 }}
                    onPress={() =>
                      whatsappText(party.phone, message(view.link!.url)).catch(
                        (e) => showError("Couldn't open WhatsApp", e),
                      )
                    }
                  />
                  <Button
                    label={Platform.OS === "web" ? "Copy" : "Share"}
                    icon="copy"
                    style={{ flex: 1 }}
                    onPress={() => copy(view.link!.url)}
                  />
                </View>
                <Button
                  write
                  label="Revoke link"
                  icon="x-circle"
                  loading={revoke.isPending}
                  onPress={() =>
                    confirmAction(
                      "Revoke this link?",
                      `${party.name} can no longer open it. You can make a new one later.`,
                      "Revoke",
                      () =>
                        revoke.mutate(undefined, {
                          onError: (e) => showError("Couldn't revoke", e),
                        }),
                    )
                  }
                />
              </View>
            </Card>
          ) : (
            <Notice tone="info" text="No link is open for this party." />
          )}
          <Card>
            <View style={{ gap: space.sm }}>
              <Txt variant="label">
                {view.link ? "Make a new link" : "Make a link"}
              </Txt>
              <ChipRow>
                {PORTAL_LINK_DAYS.map((d) => (
                  <Chip
                    key={d}
                    label={`${d} days`}
                    selected={d === days}
                    onPress={() => setDays(d)}
                  />
                ))}
              </ChipRow>
              {view.link ? (
                <Txt variant="small" tone="body">
                  The current link stops working when you make a new one.
                </Txt>
              ) : null}
              <Button
                write
                label={view.link ? "Make a new link" : "Make link"}
                icon="link"
                variant={view.link ? "secondary" : "primary"}
                loading={make.isPending}
                onPress={makeLink}
              />
            </View>
          </Card>
        </View>
      )}
    </QueryView>
  );
}
