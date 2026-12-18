import { useState } from "react";
import { View } from "react-native";
import { dscStatus, formatDate } from "@repo/core";
import type { DscCertificate } from "@repo/contracts";
import {
  Badge,
  Button,
  Card,
  Header,
  KeyValue,
  Notice,
  QueryView,
  Screen,
  TextField,
  Txt,
  showError,
  showToast,
} from "@/components";
import { confirmAction } from "@/data/confirm";
import { useData } from "@/data/DataProvider";
import { pickDscFile } from "@/data/dscFile";
import {
  useDscList,
  useRemoveDsc,
  useSetDscActive,
  useUploadDsc,
} from "@/data/dscServices";
import { space } from "@/theme";

const day = (iso: string) => formatDate(iso.slice(0, 10) as never);

/**
 * Digital signature (doc 37, T17): the firm's DSC certificates. The active one
 * signs the bill PDFs made on the server, with a visible "Digitally signed by"
 * line. The file and password stay sealed on the server; only the owner
 * uploads, switches or removes a certificate.
 */
export default function DscScreen() {
  const { services, role } = useData();
  const connected = !!services.dscService;
  const list = useDscList(connected);
  return (
    <Screen
      header={
        <Header
          title="Digital signature"
          subtitle="Sign bill PDFs with a DSC"
        />
      }
    >
      {!connected ? (
        <Notice text="Digital signatures need a connected account. Sign in to upload your DSC." />
      ) : (
        <QueryView query={list}>
          {(l) => (
            <View style={{ gap: space.md }}>
              {!l.available ? (
                <Notice text="Digital signatures are not set up on this server yet." />
              ) : null}
              {l.certificates.length ? (
                l.certificates.map((c) => (
                  <Certificate key={c.id} cert={c} owner={role === "owner"} />
                ))
              ) : (
                <Notice
                  tone="info"
                  text="No certificate yet. Bill PDFs are not signed."
                />
              )}
              {role === "owner" && l.available ? <Upload /> : null}
              <Txt variant="small" tone="body">
                Server PDFs of bills (shared from the app or the customer
                portal) carry the signature of the active certificate.
                Certificates kept on a USB token can&apos;t be exported; use a
                .pfx file exported with its private key.
              </Txt>
            </View>
          )}
        </QueryView>
      )}
    </Screen>
  );
}

function Certificate({
  cert,
  owner,
}: {
  cert: DscCertificate;
  owner: boolean;
}) {
  const status = dscStatus(cert.validTo);
  const setActive = useSetDscActive();
  const remove = useRemoveDsc();
  return (
    <Card>
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <Txt variant="label" style={{ flex: 1 }}>
            {cert.subject}
          </Txt>
          {cert.active ? <Badge label="Signing" tone="ok" /> : null}
          {status.state === "expired" ? (
            <Badge label="Expired" tone="bad" />
          ) : status.state === "soon" ? (
            <Badge label={`Expires in ${status.days} days`} tone="warn" />
          ) : null}
        </View>
        <KeyValue label="Issued by" value={cert.issuer} />
        <KeyValue
          label="Valid"
          value={`${day(cert.validFrom)} to ${day(cert.validTo)}`}
        />
        <KeyValue label="Serial" value={cert.serial} />
        {status.state === "soon" ? (
          <Notice text="Renew this certificate soon; after it expires bills are no longer signed." />
        ) : null}
        {owner ? (
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {status.state !== "expired" ? (
              <Button
                write
                label={cert.active ? "Stop signing" : "Use for signing"}
                icon={cert.active ? "pause" : "check"}
                style={{ flex: 1 }}
                loading={setActive.isPending}
                onPress={() =>
                  setActive.mutate(
                    { id: cert.id, active: !cert.active },
                    { onError: (e) => showError("Couldn't change", e) },
                  )
                }
              />
            ) : null}
            <Button
              write
              label="Remove"
              icon="trash-2"
              style={{ flex: 1 }}
              onPress={() =>
                confirmAction(
                  "Remove this certificate?",
                  "Its key is deleted from the server. Bills already signed keep their signature.",
                  "Remove",
                  () =>
                    remove.mutate(cert.id, {
                      onError: (e) => showError("Couldn't remove", e),
                    }),
                )
              }
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

function Upload() {
  const upload = useUploadDsc();
  const [file, setFile] = useState<{ name: string; base64: string } | null>(
    null,
  );
  const [password, setPassword] = useState("");
  return (
    <Card>
      <View style={{ gap: space.sm }}>
        <Txt variant="label">Add a certificate</Txt>
        <Button
          label={file ? file.name : "Choose .pfx or .p12 file"}
          icon="upload"
          onPress={async () => {
            try {
              const picked = await pickDscFile();
              if (picked) setFile(picked);
            } catch (e) {
              showError("Couldn't open the file", e);
            }
          }}
        />
        <TextField
          label="Certificate password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
        />
        <Button
          write
          label="Upload"
          icon="shield"
          variant="primary"
          disabled={!file}
          loading={upload.isPending}
          onPress={async () => {
            if (!file) return;
            try {
              await upload.mutateAsync({ file: file.base64, password });
              setFile(null);
              setPassword("");
              showToast("Certificate added");
            } catch (e) {
              showError("Couldn't add the certificate", e);
            }
          }}
        />
      </View>
    </Card>
  );
}
