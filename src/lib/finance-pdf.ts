import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds, type StudentFinanceLabel } from "@/lib/student-finance-directory";
import { BILLED_COMPONENT_TYPES } from "@/lib/fee-plan-display";
import { billingPeriodLabel, INVOICE_STATUS_LABEL } from "@/lib/invoice-display";
import { fullDate, humanize } from "@/lib/property-finance";

/**
 * Invoice and payment-receipt PDFs, drawn in the browser from rows the caller
 * can already read (RLS-scoped). Nothing is written anywhere: a document is a
 * rendering of the stored invoice / payment, so it is always available — a
 * receipt can be downloaded the moment a payment is recorded, without waiting
 * for the generate-receipt Edge Function. Amounts come from the stored paise
 * values; nothing is recalculated.
 *
 * jsPDF's built-in fonts have no ₹ glyph, so amounts are printed as "INR" /
 * "Rs." (the usual form on Indian GST invoices).
 */

type Rgb = [number, number, number];
const INK: Rgb = [17, 24, 39];
const MUTED: Rgb = [100, 116, 139];
const RULE: Rgb = [226, 232, 240];
const SOFT: Rgb = [248, 250, 252];
const ACCENT: Rgb = [15, 94, 89];
const GOOD: Rgb = [21, 128, 61];
const BAD: Rgb = [185, 28, 28];

const PAGE_W = 210;
const PAGE_H = 297;
const M = 16; // page margin (mm)
const RIGHT = PAGE_W - M;

/* ------------------------------------------------------------------ helpers */

const MODE_LABEL: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  CARD: "Card",
  NETBANKING: "Net banking",
  OTHER: "Other",
};

function modeLabel(mode: string): string {
  return MODE_LABEL[mode] ?? humanize(mode);
}

function money(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((paise ?? 0) / 100);
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? twoDigits(rest) : ""].filter(Boolean).join(" ");
}

/** Indian numbering in words: 510000 -> "Five Lakh Ten Thousand". */
function indianWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${indianWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ");
}

/** 51000050 paise -> "Indian Rupees Five Lakh Ten Thousand and Fifty Paise Only". */
function amountInWords(paise: number): string {
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  return `Indian Rupees ${indianWords(rupees)}${p ? ` and ${twoDigits(p)} Paise` : ""} Only`;
}

function setText(doc: jsPDF, size: number, color: Rgb, style: "normal" | "bold" = "normal") {
  doc.setFont("helvetica", style);
  doc.setFontSize(size);
  doc.setTextColor(...color);
}

function rule(doc: jsPDF, y: number, x1 = M, x2 = RIGHT) {
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  doc.line(x1, y, x2, y);
}

/** Small uppercase section label. */
function label(doc: jsPDF, text: string, x: number, y: number, align: "left" | "right" = "left") {
  setText(doc, 7, MUTED, "bold");
  doc.setCharSpace(0.4);
  doc.text(text.toUpperCase(), x, y, { align });
  doc.setCharSpace(0);
}

/* ------------------------------------------------------------------ issuer */

interface Issuer {
  name: string;
  /** Property name when the legal entity's name differs from it. */
  propertyLine: string | null;
  addressLines: string[];
  contact: string | null;
  gstin: string | null;
}

async function loadIssuer(propertyId: string, gstinSnapshot?: string | null): Promise<Issuer> {
  const { data: prop } = await supabase
    .from("properties")
    .select(
      "name, address_line_1, address_line_2, city, state, postal_code, phone, email, organization_id",
    )
    .eq("id", propertyId)
    .maybeSingle();
  let org: { legal_name: string | null; gstin: string | null } | null = null;
  if (prop?.organization_id) {
    const { data } = await supabase
      .from("organizations")
      .select("legal_name, gstin")
      .eq("id", prop.organization_id)
      .maybeSingle();
    org = data ?? null;
  }
  const propertyName = prop?.name ?? "Hostel";
  const legal = org?.legal_name?.trim() || null;
  const cityLine = [prop?.city, prop?.state].filter(Boolean).join(", ");
  return {
    name: legal ?? propertyName,
    propertyLine: legal && legal !== propertyName ? propertyName : null,
    addressLines: [
      prop?.address_line_1,
      prop?.address_line_2,
      [cityLine, prop?.postal_code].filter(Boolean).join(" - "),
    ].filter((l): l is string => !!l && l.trim().length > 0),
    contact: [prop?.phone, prop?.email].filter(Boolean).join("  ·  ") || null,
    gstin: gstinSnapshot || org?.gstin || null,
  };
}

/**
 * Letterhead: issuer on the left, document title and key references on the right.
 * Returns the y position below the header rule.
 */
function drawHeader(
  doc: jsPDF,
  issuer: Issuer,
  title: string,
  meta: Array<[string, string]>,
): number {
  // Thin brand bar across the top edge.
  doc.setFillColor(...ACCENT);
  doc.rect(0, 0, PAGE_W, 2.2, "F");

  let y = M + 2;
  setText(doc, 14, INK, "bold");
  doc.text(issuer.name, M, y, { maxWidth: 110 });
  y += 5.5;
  setText(doc, 8.5, MUTED);
  const lines = [
    issuer.propertyLine,
    ...issuer.addressLines,
    issuer.contact,
    issuer.gstin ? `GSTIN: ${issuer.gstin}` : null,
  ].filter((l): l is string => !!l);
  for (const l of lines) {
    doc.text(l, M, y, { maxWidth: 110 });
    y += 4;
  }

  let ry = M + 2.5;
  setText(doc, 17, ACCENT, "bold");
  doc.text(title, RIGHT, ry, { align: "right" });
  ry += 7;
  for (const [k, v] of meta) {
    setText(doc, 8.5, MUTED);
    doc.text(k, RIGHT - 36, ry, { align: "right" });
    setText(doc, 8.5, INK, "bold");
    doc.text(v, RIGHT, ry, { align: "right" });
    ry += 4.6;
  }

  const bottom = Math.max(y, ry) + 3;
  rule(doc, bottom);
  return bottom + 7;
}

function drawFooters(doc: jsPDF, note: string) {
  const pages = doc.getNumberOfPages();
  const generated = `Generated on ${fullDate(new Date().toISOString())}`;
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    rule(doc, PAGE_H - 16);
    setText(doc, 7.5, MUTED);
    doc.text(note, M, PAGE_H - 11);
    doc.text(generated, M, PAGE_H - 7);
    doc.text(`Page ${i} of ${pages}`, RIGHT, PAGE_H - 11, { align: "right" });
  }
}

/** Two-column key/value block; returns the y below it. */
function keyValues(
  doc: jsPDF,
  rows: Array<[string, string]>,
  x: number,
  y: number,
  width: number,
): number {
  for (const [k, v] of rows) {
    setText(doc, 8.5, MUTED);
    doc.text(k, x, y);
    setText(doc, 8.5, INK);
    doc.text(v, x + width, y, { align: "right", maxWidth: width - 28 });
    y += 4.8;
  }
  return y;
}

/** Ensures `needed` mm fit above the footer, adding a page if not. */
function ensureSpace(doc: jsPDF, y: number, needed: number): number {
  if (y + needed <= PAGE_H - 22) return y;
  doc.addPage();
  return M + 4;
}

function lastTableY(doc: jsPDF, fallback: number): number {
  const last = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  return last?.finalY ?? fallback;
}

const TABLE_STYLE = {
  theme: "plain" as const,
  margin: { left: M, right: M },
  styles: {
    font: "helvetica",
    fontSize: 8.5,
    textColor: INK,
    cellPadding: { top: 2.6, bottom: 2.6, left: 2.5, right: 2.5 },
    lineColor: RULE,
    lineWidth: { bottom: 0.25, top: 0, left: 0, right: 0 },
  },
  headStyles: {
    fillColor: SOFT,
    textColor: MUTED,
    fontStyle: "bold" as const,
    fontSize: 7.5,
    lineWidth: { bottom: 0.4, top: 0, left: 0, right: 0 },
  },
};

const RECEIVED_STATUSES = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"];

/** Bill-to / received-from block from a finance label: no phone or email (S3 / B25). */
const pdfStudentEmbed = (l: StudentFinanceLabel) => ({
  full_name: l.full_name,
  admission_number: l.admission_number,
  phone: null,
  email: null,
});

/* ------------------------------------------------------------------ invoice */

/** Downloads a professional A4 PDF of one invoice. Throws with a readable message on failure. */
export async function downloadInvoicePdf(invoiceId: string): Promise<void> {
  const { data: invRow, error } = await supabase
    .from("invoices")
    .select(
      "id, invoice_number, issue_date, due_date, billing_period_start, billing_period_end, status, subtotal_paise, discount_paise, tax_paise, late_fee_paise, total_paise, paid_paise, refunded_paise, balance_paise, gst_invoice, seller_gstin_snapshot, buyer_gstin_snapshot, notes, void_reason, property_id, fee_plan_id, student_id, students(full_name, admission_number, phone, email), fee_plans(name), allocations(rooms(room_number), beds(code))",
    )
    .eq("id", invoiceId)
    .single();
  if (error || !invRow) throw new Error("We couldn't load this invoice. Please try again.");
  // A finance-only Accountant reads no students rows (S3 / B25): the bill-to block then shows the
  // finance identity (name, admission number) without contact details, as on mobile.
  const [inv] = await fillStudentEmbeds(supabase, [invRow], (r) => r.students, pdfStudentEmbed);

  const loadComponents = async () => {
    if (!inv.fee_plan_id) return [];
    const { data } = await supabase
      .from("fee_plan_components")
      .select("name, component_type, amount_paise, display_order")
      .eq("fee_plan_id", inv.fee_plan_id)
      .eq("is_active", true);
    return data ?? [];
  };
  const [issuer, components, paymentsRes] = await Promise.all([
    loadIssuer(inv.property_id, inv.seller_gstin_snapshot),
    loadComponents(),
    supabase
      .from("payments")
      .select(
        "payment_number, paid_at, created_at, mode, amount_paise, status, offline_reference, provider_payment_ref",
      )
      .eq("invoice_id", invoiceId)
      .in("status", RECEIVED_STATUSES)
      .order("created_at", { ascending: true }),
  ]);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const isTax = !!inv.gst_invoice;
  let y = drawHeader(doc, issuer, isTax ? "TAX INVOICE" : "INVOICE", [
    ["Invoice no.", inv.invoice_number],
    ["Issue date", fullDate(inv.issue_date)],
    ["Due date", fullDate(inv.due_date)],
  ]);

  // Billed to (left) and invoice details (right).
  const colW = (PAGE_W - 2 * M - 10) / 2;
  const student = inv.students;
  label(doc, "Billed to", M, y);
  label(doc, "Invoice details", M + colW + 10, y);
  y += 5.5;
  setText(doc, 11, INK, "bold");
  doc.text(student?.full_name ?? "Resident", M, y, { maxWidth: colW });
  let ly = y + 5;
  setText(doc, 8.5, MUTED);
  const room = inv.allocations?.rooms?.room_number;
  const bed = inv.allocations?.beds?.code;
  const billTo = [
    student?.admission_number ? `Admission no. ${student.admission_number}` : null,
    room || bed
      ? [room ? `Room ${room}` : null, bed ? `Bed ${bed}` : null].filter(Boolean).join(", ")
      : null,
    student?.phone ?? null,
    student?.email ?? null,
    inv.buyer_gstin_snapshot ? `GSTIN: ${inv.buyer_gstin_snapshot}` : null,
  ].filter((l): l is string => !!l);
  for (const l of billTo) {
    doc.text(l, M, ly, { maxWidth: colW });
    ly += 4.2;
  }

  const statusLabel = INVOICE_STATUS_LABEL[inv.status] ?? humanize(inv.status);
  // fee_plans is staff-readable only (fee_plans_view): for a student, or staff without that
  // permission, the embed comes back null even when the invoice has a plan — so only say
  // "One-off charge" when there truly is no plan, and omit the row when the name is hidden.
  const feePlanLabel = inv.fee_plans?.name ?? (inv.fee_plan_id ? null : "One-off charge");
  const ry = keyValues(
    doc,
    [
      ["Billing period", billingPeriodLabel(inv.billing_period_start, inv.billing_period_end)],
      ...(feePlanLabel ? ([["Fee plan", feePlanLabel]] as Array<[string, string]>) : []),
      ["Status", statusLabel],
    ],
    M + colW + 10,
    y - 0.5,
    colW,
  );
  y = Math.max(ly, ry) + 6;

  // Line items: itemised from the fee plan only when its billed components still add up
  // to what this invoice stored; otherwise one line for the stored subtotal (never invented).
  const period = billingPeriodLabel(inv.billing_period_start, inv.billing_period_end);
  const billed = components
    .filter((c) => BILLED_COMPONENT_TYPES.some((t) => t === c.component_type))
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  const billedSum = billed.reduce((s, c) => s + c.amount_paise, 0);
  const items: Array<[string, string, string]> =
    billed.length > 0 && billedSum === inv.subtotal_paise
      ? billed.map((c) => {
          const type = humanize(c.component_type);
          // "Rent" stays "Rent"; "Room charges" becomes "Room charges (Rent)".
          const description =
            c.name.trim().toLowerCase() === type.toLowerCase() ? c.name : `${c.name} (${type})`;
          return [description, period, money(c.amount_paise)];
        })
      : [
          [
            inv.notes?.trim() ||
              (inv.fee_plans?.name ? `${inv.fee_plans.name} — hostel fees` : "Hostel charges"),
            period,
            money(inv.subtotal_paise),
          ],
        ];

  autoTable(doc, {
    ...TABLE_STYLE,
    startY: y,
    head: [["#", "Description", "Period", "Amount (INR)"]],
    body: items.map((r, i) => [String(i + 1), ...r]),
    columnStyles: {
      0: { cellWidth: 10, textColor: MUTED },
      2: { cellWidth: 48, textColor: MUTED },
      3: { cellWidth: 34, halign: "right" },
    },
    didParseCell: (d) => {
      if (d.section === "head" && d.column.index === 3) d.cell.styles.halign = "right";
    },
  });
  y = lastTableY(doc, y) + 6;

  // Totals (right) and amount in words (left).
  y = ensureSpace(doc, y, 62);
  const totalsX = PAGE_W - M - 78;
  const totals: Array<[string, string, "normal" | "strong" | "due"]> = [
    ["Subtotal", money(inv.subtotal_paise), "normal"],
  ];
  if (inv.discount_paise > 0) totals.push(["Discount", `- ${money(inv.discount_paise)}`, "normal"]);
  if (inv.tax_paise > 0 || isTax) totals.push(["Tax", money(inv.tax_paise), "normal"]);
  if (inv.late_fee_paise > 0) totals.push(["Late fee", money(inv.late_fee_paise), "normal"]);
  totals.push(["Total", `INR ${money(inv.total_paise)}`, "strong"]);
  totals.push(["Amount paid", money(inv.paid_paise), "normal"]);
  if (inv.refunded_paise > 0) totals.push(["Refunded", money(inv.refunded_paise), "normal"]);
  totals.push([
    "Balance due",
    inv.status === "VOID" ? "Not payable" : `INR ${money(inv.balance_paise)}`,
    "due",
  ]);

  let ty = y;
  for (const [k, v, kind] of totals) {
    if (kind === "strong") {
      ty += 1.4;
      rule(doc, ty - 4.4, totalsX, RIGHT);
    }
    if (kind === "due") {
      doc.setFillColor(...SOFT);
      doc.rect(totalsX, ty - 4.4, RIGHT - totalsX, 7.6, "F");
    }
    const strong = kind !== "normal";
    setText(doc, strong ? 9.5 : 8.5, strong ? INK : MUTED, strong ? "bold" : "normal");
    doc.text(k, totalsX + 2.5, ty);
    setText(
      doc,
      strong ? 9.5 : 8.5,
      kind === "due" ? (inv.status === "VOID" ? MUTED : inv.balance_paise > 0 ? BAD : GOOD) : INK,
      strong ? "bold" : "normal",
    );
    doc.text(v, RIGHT - 2.5, ty, { align: "right" });
    ty += kind === "strong" ? 6.4 : 5.4;
  }

  label(doc, "Amount in words", M, y);
  setText(doc, 8.5, INK);
  doc.text(amountInWords(inv.total_paise), M, y + 5, { maxWidth: totalsX - M - 8 });
  y = Math.max(ty, y + 14) + 6;

  if (inv.status === "VOID") {
    y = ensureSpace(doc, y, 18);
    doc.setDrawColor(...BAD);
    doc.setLineWidth(0.4);
    doc.roundedRect(M, y - 4, PAGE_W - 2 * M, 12, 1.5, 1.5, "S");
    setText(doc, 9, BAD, "bold");
    doc.text("This invoice has been cancelled and is not payable.", M + 4, y + 1);
    if (inv.void_reason) {
      setText(doc, 8, MUTED);
      doc.text(`Reason: ${inv.void_reason}`, M + 4, y + 5.5, { maxWidth: PAGE_W - 2 * M - 8 });
    }
    y += 16;
  }

  const payments = paymentsRes.data ?? [];
  if (payments.length > 0) {
    y = ensureSpace(doc, y, 30);
    label(doc, "Payments received", M, y);
    autoTable(doc, {
      ...TABLE_STYLE,
      startY: y + 2.5,
      head: [["Receipt no.", "Date", "Method", "Reference", "Amount (INR)"]],
      body: payments.map((p) => [
        p.payment_number,
        fullDate(p.paid_at ?? p.created_at),
        modeLabel(p.mode),
        p.offline_reference || p.provider_payment_ref || "—",
        money(p.amount_paise),
      ]),
      columnStyles: { 4: { halign: "right", cellWidth: 34 } },
      didParseCell: (d) => {
        if (d.section === "head" && d.column.index === 4) d.cell.styles.halign = "right";
      },
    });
    y = lastTableY(doc, y) + 7;
  }

  if (inv.notes?.trim() && items.length > 0 && items[0][0] !== inv.notes.trim()) {
    y = ensureSpace(doc, y, 16);
    label(doc, "Notes", M, y);
    setText(doc, 8.5, INK);
    doc.text(inv.notes.trim(), M, y + 5, { maxWidth: PAGE_W - 2 * M });
    y += 14;
  }

  if (inv.status !== "VOID" && inv.balance_paise > 0) {
    y = ensureSpace(doc, y, 12);
    setText(doc, 8.5, MUTED);
    doc.text(
      `Please pay the balance of INR ${money(inv.balance_paise)} by ${fullDate(inv.due_date)}. Quote ${inv.invoice_number} with your payment.`,
      M,
      y,
      { maxWidth: PAGE_W - 2 * M },
    );
  }

  drawFooters(doc, "This is a computer-generated invoice and does not require a signature.");
  doc.save(`Invoice-${inv.invoice_number}.pdf`);
}

/* ------------------------------------------------------------------ receipt */

/** Downloads an A4 PDF receipt for one payment. Throws with a readable message on failure. */
export async function downloadReceiptPdf(paymentId: string): Promise<void> {
  const { data: payRow, error } = await supabase
    .from("payments")
    .select(
      "id, payment_number, amount_paise, mode, status, offline_reference, provider_payment_ref, cheque_date, notes, paid_at, created_at, property_id, provider, student_id, students(full_name, admission_number, phone, email), invoices(invoice_number, billing_period_start, billing_period_end, total_paise, paid_paise, balance_paise, status)",
    )
    .eq("id", paymentId)
    .single();
  if (error || !payRow) throw new Error("We couldn't load this payment. Please try again.");
  const [pay] = await fillStudentEmbeds(supabase, [payRow], (r) => r.students, pdfStudentEmbed);
  if (!RECEIVED_STATUSES.includes(pay.status)) {
    throw new Error("A receipt is only issued for a successful payment.");
  }

  const issuer = await loadIssuer(pay.property_id);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const paidOn = fullDate(pay.paid_at ?? pay.created_at);
  let y = drawHeader(doc, issuer, "PAYMENT RECEIPT", [
    ["Receipt no.", pay.payment_number],
    ["Date", paidOn],
  ]);

  const colW = (PAGE_W - 2 * M - 10) / 2;
  const student = pay.students;
  label(doc, "Received from", M, y);
  label(doc, "Payment details", M + colW + 10, y);
  y += 5.5;
  setText(doc, 11, INK, "bold");
  doc.text(student?.full_name ?? "Resident", M, y, { maxWidth: colW });
  let ly = y + 5;
  setText(doc, 8.5, MUTED);
  for (const l of [
    student?.admission_number ? `Admission no. ${student.admission_number}` : null,
    student?.phone ?? null,
    student?.email ?? null,
  ].filter((v): v is string => !!v)) {
    doc.text(l, M, ly, { maxWidth: colW });
    ly += 4.2;
  }
  const reference = pay.offline_reference || pay.provider_payment_ref;
  const details: Array<[string, string]> = [
    ["Payment method", modeLabel(pay.mode)],
    ...(reference
      ? ([[pay.mode === "CHEQUE" ? "Cheque no." : "Reference", reference]] as Array<
          [string, string]
        >)
      : []),
    ...(pay.cheque_date
      ? ([["Cheque date", fullDate(pay.cheque_date)]] as Array<[string, string]>)
      : []),
    ["Against invoice", pay.invoices?.invoice_number ?? "—"],
  ];
  const ry = keyValues(doc, details, M + colW + 10, y - 0.5, colW);
  y = Math.max(ly, ry) + 7;

  // Amount received panel.
  doc.setFillColor(...SOFT);
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  doc.roundedRect(M, y, PAGE_W - 2 * M, 22, 2, 2, "FD");
  label(doc, "Amount received", M + 5, y + 7);
  setText(doc, 16, ACCENT, "bold");
  doc.text(`INR ${money(pay.amount_paise)}`, RIGHT - 5, y + 9, { align: "right" });
  setText(doc, 8.5, INK);
  doc.text(amountInWords(pay.amount_paise), M + 5, y + 16, { maxWidth: PAGE_W - 2 * M - 10 });
  y += 30;

  if (pay.status !== "CAPTURED") {
    setText(doc, 8.5, BAD, "bold");
    doc.text(
      pay.status === "REFUNDED"
        ? "This payment has since been refunded in full."
        : "Part of this payment has since been refunded.",
      M,
      y,
    );
    y += 7;
  }

  if (pay.invoices) {
    label(
      doc,
      `Invoice ${pay.invoices.invoice_number} — position as on ${fullDate(new Date().toISOString())}`,
      M,
      y,
    );
    autoTable(doc, {
      ...TABLE_STYLE,
      startY: y + 2.5,
      head: [["Billing period", "Invoice total", "Paid to date", "Balance (INR)"]],
      body: [
        [
          billingPeriodLabel(pay.invoices.billing_period_start, pay.invoices.billing_period_end),
          money(pay.invoices.total_paise),
          money(pay.invoices.paid_paise),
          money(pay.invoices.balance_paise),
        ],
      ],
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } },
      didParseCell: (d) => {
        if (d.section === "head" && d.column.index > 0) d.cell.styles.halign = "right";
      },
    });
    y = lastTableY(doc, y) + 7;
  }

  if (pay.notes?.trim()) {
    label(doc, "Notes", M, y);
    setText(doc, 8.5, INK);
    doc.text(pay.notes.trim(), M, y + 5, { maxWidth: PAGE_W - 2 * M });
  }

  drawFooters(
    doc,
    pay.provider === "simulated"
      ? "TEST PAYMENT — not a real receipt. Computer-generated; no signature required."
      : "This is a computer-generated receipt and does not require a signature.",
  );
  doc.save(`Receipt-${pay.payment_number}.pdf`);
}
