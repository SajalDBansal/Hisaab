import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import {
  BILL_SCAN_MAX_BYTES,
  BillScanContentType,
  type BillScanResult,
} from "@repo/contracts";
import {
  formatDate,
  formatINR,
  SCAN_TOTAL_TOLERANCE,
  type DocumentFile,
  type Item,
  type ScannedLine,
} from "@repo/core";
import {
  Badge,
  Button,
  Card,
  Chip,
  Notice,
  Txt,
  showError,
} from "@/components";
import { readFileBase64 } from "@/data/documentFiles";
import { useFeature } from "@/data/queries";
import { useServiceMutation, useServiceQuery } from "@/data/scopedHooks";
import { pickFiles, type FileSource } from "@/documents/pickFiles";
import { space } from "@/theme";
import type { LineDraft } from "./invoiceDraft";

/** A form line from a scanned bill line (rates as printed, before GST). */
export function scannedLineDraft(
  itemId: string,
  line: ScannedLine,
  key: number,
): LineDraft {
  return {
    key,
    itemId,
    qty: String(line.qty),
    rate: (line.rate / 100).toFixed(2),
    discountPercent: line.discountPercent ? String(line.discountPercent) : "",
    discountAmount:
      line.discountAmount === undefined
        ? undefined
        : (line.discountAmount / 100).toFixed(2),
    inAlt: false,
  };
}

const FREIGHT = /freight|transport|cartage|carriage|delivery/i;
/** Charges that go into the form's Freight field; the rest are listed to add by hand. */
export const scannedFreight = (result: BillScanResult) =>
  result.review.charges
    .filter((c) => FREIGHT.test(c.name))
    .reduce((sum, c) => sum + c.amount, 0);

/**
 * AI bill scanning (doc 37, T69) on a new purchase: a photo or PDF of the
 * supplier's bill goes to the server, which asks Claude to read it. The form
 * is filled for the user to check; nothing is saved until they save.
 */
export function ScanBill({
  result,
  done,
  items,
  onScanned,
  onUseItem,
  onPickItem,
  onAddItem,
  formTotal,
}: {
  result: BillScanResult | null;
  /** Scanned lines already on the form. */
  done: number[];
  items: Item[];
  onScanned: (result: BillScanResult, file?: DocumentFile) => void;
  onUseItem: (index: number, item: Item) => void;
  onPickItem: (index: number) => void;
  onAddItem: (index: number) => void;
  /** The form's bill total now, checked against the bill's printed total. */
  formTotal: number;
}) {
  const featureOn = useFeature("aiScan");
  const status = useServiceQuery({
    queryKey: ["bill-scan-status"],
    queryFn: (s) => s.billScanService.status(),
    enabled: featureOn,
  });
  const scan = useServiceMutation({
    mutationFn: (s, input: Parameters<typeof s.billScanService.scan>[0]) =>
      s.billScanService.scan(input),
  });
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!featureOn || !status.data) return null;
  const s = status.data;
  if (!s.configured)
    return (
      <Notice
        tone="info"
        text="AI bill scanning is on, but the server has no Anthropic API key yet. Whoever runs your server needs to set ANTHROPIC_API_KEY."
      />
    );

  const run = async (source: FileSource) => {
    setBusy(true);
    try {
      let file: DocumentFile | undefined;
      if (!s.sample) {
        [file] = await pickFiles(source);
        if (!file) return;
        const type = BillScanContentType.safeParse(file.contentType);
        if (!type.success)
          throw new Error("Choose a JPG or PNG photo, or a PDF.");
        if (file.sizeBytes > BILL_SCAN_MAX_BYTES)
          throw new Error("The file is larger than 3.5 MB.");
        const data = await readFileBase64(file.uri);
        onScanned(
          await scan.mutateAsync({ contentType: type.data, data }),
          file,
        );
      } else
        onScanned(
          await scan.mutateAsync({
            contentType: "image/jpeg",
            data: "c2FtcGxlIGJpbGw=",
          }),
        );
      setChoosing(false);
      void status.refetch();
    } catch (error) {
      showError("Couldn't scan the bill", error);
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (id: string) => items.find((i) => i.id === id);
  const review = result?.review;
  const open = review
    ? review.lines
        .map((line, index) => ({ line, index }))
        .filter(({ line, index }) => !line.itemId && !done.includes(index))
    : [];
  const otherCharges = review?.charges.filter((c) => !FREIGHT.test(c.name));
  return (
    <View style={{ gap: space.sm }}>
      {choosing && !s.sample ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          <Button
            label="Camera"
            icon="camera"
            size="sm"
            loading={busy}
            onPress={() => void run("camera")}
          />
          <Button
            label="Gallery"
            icon="image"
            size="sm"
            disabled={busy}
            onPress={() => void run("gallery")}
          />
          <Button
            label="PDF or file"
            icon="paperclip"
            size="sm"
            disabled={busy}
            onPress={() => void run("file")}
          />
        </View>
      ) : (
        <Button
          label={
            s.sample
              ? "Scan a sample bill"
              : result
                ? "Scan another bill"
                : "Scan bill"
          }
          icon="camera"
          loading={busy}
          onPress={() => (s.sample ? void run("file") : setChoosing(true))}
        />
      )}
      {s.sample && !review ? (
        <Txt variant="small" tone="body">
          Demo books: scanning fills in a built-in sample bill instead of
          reading a photo.
        </Txt>
      ) : null}
      {!s.sample && s.limitPerDay ? (
        <Txt variant="small" tone="body">
          Read by Claude (Anthropic) · {s.usedToday} of {s.limitPerDay} scans
          used today
        </Txt>
      ) : null}
      {review && result ? (
        <Card variant="soft" style={{ gap: space.sm }}>
          <View
            style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}
          >
            <Badge
              label={result.sample ? "Sample bill" : "Scanned"}
              tone={result.sample ? "dashed" : "ink"}
            />
            {review.warnings.length ? (
              <Badge label={`${review.warnings.length} to check`} tone="warn" />
            ) : (
              <Badge label="Totals match" tone="ok" />
            )}
          </View>
          <Txt variant="small">
            {result.sample
              ? "This is a made-up bill to show how scanning works. Check every field before saving."
              : "Filled from the bill. Check every field against the bill before saving."}
          </Txt>
          <Txt variant="small" tone="body" num>
            {review.supplier.name || "Supplier not read"}
            {review.supplier.gstin ? ` · ${review.supplier.gstin}` : ""}
            {review.supplierInvoiceNo
              ? ` · No. ${review.supplierInvoiceNo}`
              : ""}
            {review.date ? ` · ${formatDate(review.date)}` : ""}
            {review.totals.printed !== null
              ? ` · Bill total ${formatINR(review.totals.printed)}`
              : ""}
          </Txt>
          {review.totals.printed !== null &&
          Math.abs(formTotal - review.totals.printed) > SCAN_TOTAL_TOLERANCE ? (
            <Notice
              text={`The form's total is ${formatINR(formTotal)}; the bill says ${formatINR(review.totals.printed)}. Check the items, GST rates and charges.`}
            />
          ) : null}
          {review.warnings
            .filter((w) => !/^lines\.\d+\.itemId$/.test(w.field))
            .map((w) => (
              <Notice key={`${w.field}-${w.message}`} text={w.message} />
            ))}
          {!review.supplier.partyId && review.supplier.name ? (
            <Button
              write
              label={`Add ${review.supplier.name} as a supplier`}
              icon="user-plus"
              size="sm"
              onPress={() =>
                router.push(
                  `/party/new?type=supplier&pick=1&name=${encodeURIComponent(review.supplier.name)}&gstin=${encodeURIComponent(review.supplier.gstin)}`,
                )
              }
            />
          ) : null}
          {open.map(({ line, index }) => (
            <View key={index} style={{ gap: space.xs }}>
              <Txt variant="small" bold>
                Not matched: {line.description}
              </Txt>
              <Txt variant="small" tone="body" num>
                {line.qty} {line.unit ?? ""} × {formatINR(line.rate)}
                {line.hsn ? ` · HSN ${line.hsn}` : ""}
                {line.gstRate !== undefined ? ` · GST ${line.gstRate}%` : ""}
              </Txt>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: space.sm,
                }}
              >
                {line.suggestions.flatMap((id) => {
                  const item = nameOf(id);
                  return item
                    ? [
                        <Chip
                          key={id}
                          label={item.name}
                          onPress={() => onUseItem(index, item)}
                        />,
                      ]
                    : [];
                })}
                <Button
                  label="Pick item"
                  size="sm"
                  onPress={() => onPickItem(index)}
                />
                <Button
                  label="Add new item"
                  icon="plus"
                  size="sm"
                  onPress={() => onAddItem(index)}
                />
              </View>
            </View>
          ))}
          {otherCharges?.length ? (
            <Txt variant="small" tone="body">
              Also on the bill:{" "}
              {otherCharges
                .map(
                  (c) => `${c.name} ${formatINR(c.amount)} (GST ${c.gstRate}%)`,
                )
                .join(", ")}
              . Add these under charges if they apply.
            </Txt>
          ) : null}
        </Card>
      ) : null}
    </View>
  );
}
