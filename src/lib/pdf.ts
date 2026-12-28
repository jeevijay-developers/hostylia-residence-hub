import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CsvColumn } from "@/lib/csv";

/**
 * jsPDF's built-in fonts (Helvetica) only cover WinAnsi. A character outside
 * it is written as its low byte, so "₹" (U+20B9) prints as 0xB9 = "¹" and
 * every amount read like "¹1,500.00" (QA issue 06, "Refund Summary" and other
 * finance exports). Same convention as finance-pdf.ts: the rupee sign becomes
 * "Rs." in the PDF only; the digits and amounts are untouched. Narrow /
 * non-breaking spaces from Intl output and the Unicode minus are mapped to
 * their WinAnsi equivalents for the same reason.
 */
export function toPdfText(value: string): string {
  return value
    .replace(/₹\s?/g, "Rs. ")
    .replace(/[\u202F\u2009\u2007]/g, " ")
    .replace(/\u2212/g, "-");
}

/**
 * Renders the same on-screen rows used for CSV export as a table in a
 * client-side PDF — no Edge Function, no server round-trip, same RLS-scoped
 * data the caller already has.
 */
export function downloadPdf<Row extends Record<string, unknown>>(
  filename: string,
  title: string,
  rows: Row[],
  columns: CsvColumn<Row>[],
) {
  const doc = new jsPDF({ orientation: columns.length > 5 ? "landscape" : "portrait" });
  doc.setFontSize(14);
  doc.text(toPdfText(title), 14, 15);
  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text(`Generated ${new Date().toLocaleString()}`, 14, 21);

  autoTable(doc, {
    startY: 26,
    head: [columns.map((c) => toPdfText(c.label))],
    body: rows.map((row) =>
      columns.map((c) => {
        const v = c.format ? c.format(row[c.key], row) : row[c.key];
        return v === null || v === undefined ? "" : toPdfText(String(v));
      }),
    ),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [30, 41, 59] },
  });

  doc.save(filename);
}
