import {
  reportCsv,
  reportHtml,
  reportXlsx,
  type ReportDocument,
} from "@repo/core";
import { File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";

export type ReportFormat = "pdf" | "csv" | "xlsx";

/** A JSON file (the GSTR-1 upload file) through the share sheet. */
export async function saveJsonFile(fileName: string, data: unknown) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("File sharing is unavailable on this device.");
  const file = new File(Paths.cache, `${fileName}.json`);
  if (file.exists) file.delete();
  file.create();
  await file.write(JSON.stringify(data));
  await Sharing.shareAsync(file.uri, {
    mimeType: "application/json",
    UTI: "public.json",
    dialogTitle: fileName,
  });
}

/** An XML file (the Tally import file) through the share sheet. */
export async function saveXmlFile(fileName: string, xml: string) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("File sharing is unavailable on this device.");
  const file = new File(Paths.cache, `${fileName}.xml`);
  if (file.exists) file.delete();
  file.create();
  await file.write(xml);
  await Sharing.shareAsync(file.uri, {
    mimeType: "application/xml",
    UTI: "public.xml",
    dialogTitle: fileName,
  });
}

/** Phone exports use the system share sheet so users can choose Files, Drive, email or another app. */
export async function saveReportFile(
  report: ReportDocument,
  format: ReportFormat,
) {
  if (
    format === "pdf" &&
    report.sections.reduce((n, s) => n + s.rows.length, 0) > 5_000
  )
    throw new Error(
      "This PDF is too large. Download CSV or choose a shorter period.",
    );
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("File sharing is unavailable on this device.");
  const file = new File(Paths.cache, `${report.fileName}.${format}`);
  if (file.exists) file.delete();
  if (format === "csv") {
    file.create();
    await file.write(reportCsv(report));
  } else if (format === "xlsx") {
    file.create();
    await file.write(reportXlsx(report));
  } else {
    const landscape = report.sections.some((s) => s.columns.length > 5);
    const pdf = await Print.printToFileAsync({
      html: reportHtml(report),
      base64: true,
      width: landscape ? 842 : 595,
      height: landscape ? 595 : 842,
    });
    try {
      if (!pdf.base64)
        throw new Error("Couldn't create the PDF. Please try again.");
      file.create();
      await file.write(pdf.base64, { encoding: "base64" });
    } finally {
      const temporary = new File(pdf.uri);
      if (temporary.exists) temporary.delete();
    }
  }
  await Sharing.shareAsync(file.uri, {
    mimeType:
      format === "pdf"
        ? "application/pdf"
        : format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "text/csv",
    UTI:
      format === "pdf"
        ? "com.adobe.pdf"
        : format === "xlsx"
          ? "org.openxmlformats.spreadsheetml.sheet"
          : "public.comma-separated-values-text",
    dialogTitle: report.title,
  });
}
