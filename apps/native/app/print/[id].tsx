import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  DEFAULT_CHEQUE_LAYOUT,
  PAGE_WIDTH,
  chequeHtml,
  retailLayout,
  type PrintLayout,
} from "@repo/core";
import {
  Button,
  FooterBar,
  Header,
  HtmlPreview,
  QueryView,
  Screen,
  Segmented,
  Txt,
  showError,
} from "@/components";
import { printHtml, sharePdf, whatsappText } from "@/data/print";
import {
  useFirm,
  useInvoiceSettings,
  useLedgers,
  usePrintable,
  useVoucher,
} from "@/data/queries";
import { space } from "@/theme";

/** Preview a voucher as it will print, then share it as a PDF, print it or send a WhatsApp message. */
export default function PrintScreen() {
  const { id, cheque: chequeParam } = useLocalSearchParams<{
    id: string;
    cheque?: string;
  }>();
  const settings = useInvoiceSettings();
  const [template, setTemplate] = useState<PrintLayout | "cheque" | undefined>(
    chequeParam ? "cheque" : undefined,
  );
  const detail = useVoucher(id).data;
  // Retail bills (doc 37, T02) open on the firm's thermal roll.
  const retail = !!detail?.voucher.retail;
  // A payment made by cheque from a bank account prints the cheque (doc 37, T46).
  const ledgers = useLedgers();
  const firm = useFirm();
  const paid = detail?.voucher;
  const bank = ledgers.data?.find(
    (l) => l.ledger.id === paid?.ledgerId && l.ledger.kind === "bank",
  )?.ledger;
  const chequeable =
    paid?.type === "payment" && paid.mode === "cheque" && !!bank;
  const cheque =
    chequeable && template === "cheque" && paid
      ? chequeHtml({
          layout: bank?.chequeLayout ?? DEFAULT_CHEQUE_LAYOUT,
          payee: detail?.party?.name ?? "",
          amount: paid.amount,
          date: paid.date,
          firmName: firm.data?.name ?? "",
        })
      : "";
  const saved: PrintLayout | undefined = settings.data
    ? retail
      ? retailLayout(settings.data)
      : settings.data.template
    : undefined;
  const chosen: PrintLayout =
    template && template !== "cheque" ? template : (saved ?? "classic");
  const doc = usePrintable(id, chosen);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      showError("Couldn't share", e);
    } finally {
      setBusy(false);
    }
  };

  const d = doc.data;
  return (
    <Screen
      header={
        <Header
          title={
            d ? `${d.title[0]}${d.title.slice(1).toLowerCase()}` : "Preview"
          }
          subtitle="Share as PDF or print"
        />
      }
      footer={
        cheque ? (
          <FooterBar>
            <Button
              label="Print cheque"
              icon="printer"
              variant="primary"
              style={{ flex: 1 }}
              onPress={() => run(() => printHtml(cheque))}
            />
          </FooterBar>
        ) : d ? (
          <FooterBar>
            {d.phone ? (
              <Button
                label="Message"
                icon="message-circle"
                onPress={() => run(() => whatsappText(d.phone, d.shareText))}
              />
            ) : null}
            <Button
              label="Print"
              icon="printer"
              onPress={() => run(() => printHtml(d.html))}
            />
            <Button
              label="Share PDF"
              icon="share-2"
              variant="primary"
              loading={busy}
              onPress={() => run(() => sharePdf(d.html, d.fileName, d.title))}
              style={{ flex: 1 }}
            />
          </FooterBar>
        ) : null
      }
    >
      <Segmented<PrintLayout | "cheque">
        value={cheque ? "cheque" : chosen}
        onChange={setTemplate}
        options={[
          { value: "classic", label: "Classic" },
          { value: "modern", label: "Modern" },
          { value: "compact", label: "80 mm" },
          { value: "compact-58", label: "58 mm" },
          ...(chequeable
            ? [{ value: "cheque" as const, label: "Cheque" }]
            : []),
        ]}
      />
      {cheque ? (
        <View style={{ gap: space.sm }}>
          <HtmlPreview html={cheque} height={220} pageWidth={800} />
          <Txt variant="caption" tone="body">
            Put the cheque leaf in the printer as for a test print. Positions
            come from the bank account's cheque layout (bank book → Cheque
            layout).
          </Txt>
        </View>
      ) : (
        <QueryView query={doc}>
          {(p) => (
            <View style={{ gap: space.sm }}>
              <HtmlPreview
                html={p.html}
                height={
                  chosen === "compact" || chosen === "compact-58" ? 760 : 560
                }
                pageWidth={PAGE_WIDTH[chosen]}
              />
              <Txt variant="caption" tone="body">
                {template && template !== saved
                  ? "Previewing another format. Change the default in Settings → Invoice and numbering."
                  : "Share PDF sends the bill as a PDF file — pick WhatsApp, Gmail or any app. Message only sends a short WhatsApp text with the amount."}
              </Txt>
            </View>
          )}
        </QueryView>
      )}
    </Screen>
  );
}
