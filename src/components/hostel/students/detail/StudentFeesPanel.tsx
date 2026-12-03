import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  ExternalLink,
  FileText,
  IndianRupee,
  PiggyBank,
  Plus,
  ReceiptIndianRupee,
  RotateCcw,
  Undo2,
  Wallet,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { INVOICE_STATUS_TONE, PAYMENT_STATUS_LABEL, PAYMENT_STATUS_TONE } from "@/lib/finance";
import type { InvoiceStatus, PaymentStatus } from "@/lib/finance";
import { formatIstDate } from "@/lib/ist";
import {
  INVOICE_LIST_LIMIT,
  PAYMENT_LIST_LIMIT,
  type useStudentDepositLedger,
  type useStudentInvoices,
  type useStudentPayments,
} from "@/lib/student-detail";
import {
  studentInvoicesLink,
  studentPaymentsLink,
  type StudentDetailArea,
  type StudentDetailPermissions,
} from "@/lib/student-detail-access";
import { formatRupees } from "@/lib/student-placement";
import { cn } from "@/lib/utils";

import { titleCase } from "./student-detail-display";
import { DetailEmpty, DetailPill, DetailSectionError } from "./StudentDetailUi";

const INVOICE_META: Record<InvoiceStatus, { label: string; icon: LucideIcon }> = {
  DRAFT: { label: "Draft", icon: CircleDashed },
  ISSUED: { label: "Due", icon: Clock },
  PARTIALLY_PAID: { label: "Part paid", icon: CircleDashed },
  PAID: { label: "Paid", icon: CircleCheck },
  OVERDUE: { label: "Overdue", icon: AlertTriangle },
  VOID: { label: "Cancelled", icon: Ban },
  PARTIALLY_REFUNDED: { label: "Part refunded", icon: Undo2 },
  REFUNDED: { label: "Refunded", icon: RotateCcw },
};

const PAYMENT_ICON: Record<PaymentStatus, LucideIcon> = {
  CREATED: CircleDashed,
  PENDING: Clock,
  AUTHORIZED: Clock,
  CAPTURED: CircleCheck,
  FAILED: XCircle,
  CANCELLED: Ban,
  PARTIALLY_REFUNDED: Undo2,
  REFUNDED: RotateCcw,
};

function isInvoiceStatus(s: string): s is InvoiceStatus {
  return Object.hasOwn(INVOICE_META, s);
}
function isPaymentStatus(s: string): s is PaymentStatus {
  return Object.hasOwn(PAYMENT_ICON, s);
}

function InvoiceStatusPill({ status }: { status: string }) {
  if (!isInvoiceStatus(status)) {
    return (
      <DetailPill
        icon={CircleDashed}
        label={titleCase(status) ?? status}
        className="bg-muted text-muted-foreground"
      />
    );
  }
  const meta = INVOICE_META[status];
  // VOID's tone carries a line-through for the amount column, not the pill.
  const tone = INVOICE_STATUS_TONE[status].replace("line-through", "").trim();
  return <DetailPill icon={meta.icon} label={meta.label} className={tone} />;
}

function PaymentStatusPill({ status }: { status: string }) {
  if (!isPaymentStatus(status)) {
    return (
      <DetailPill
        icon={CircleDashed}
        label={titleCase(status) ?? status}
        className="bg-muted text-muted-foreground"
      />
    );
  }
  const tone = PAYMENT_STATUS_TONE[status].replace("line-through", "").trim();
  return (
    <DetailPill icon={PAYMENT_ICON[status]} label={PAYMENT_STATUS_LABEL[status]} className={tone} />
  );
}

function SectionTitle({
  icon: Icon,
  title,
  action,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
        {title}
      </h3>
      {action}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true">
      {Array.from({ length: 3 }).map((_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-xl" />
      ))}
    </div>
  );
}

/**
 * Invoices (opening dues / one-off charges included), payments and the
 * deposit ledger for one student, each shown only when the caller can read it.
 * Money actions open the same dialogs as the Students directory; nothing here
 * updates optimistically — the lists refetch after the server confirms.
 */
export function StudentFeesPanel({
  area,
  permissions,
  isArchived,
  invoicesQ,
  paymentsQ,
  depositQ,
  onRecordPayment,
  onAddCharge,
  onNavigateToProperty,
}: {
  area: StudentDetailArea;
  permissions: StudentDetailPermissions;
  isArchived: boolean;
  invoicesQ: ReturnType<typeof useStudentInvoices>;
  paymentsQ: ReturnType<typeof useStudentPayments>;
  depositQ: ReturnType<typeof useStudentDepositLedger>;
  onRecordPayment: () => void;
  onAddCharge: () => void;
  onNavigateToProperty?: () => void;
}) {
  const inv = invoicesQ.data;
  const dues = inv?.duesPaise ?? 0;
  const canPay = permissions.canRecordPayment && !isArchived && dues > 0;
  const canCharge = permissions.canAddCharge && permissions.canEdit && !isArchived;

  return (
    <div className="space-y-6">
      {canPay || canCharge ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-muted/20 p-3">
          <p className="mr-auto text-sm text-muted-foreground">
            {dues > 0 ? (
              <>
                <span className="font-semibold text-destructive">{formatRupees(dues)}</span> is
                outstanding.
              </>
            ) : (
              "Nothing is outstanding."
            )}
          </p>
          {canCharge ? (
            <Button
              variant="outline"
              size="sm"
              className="h-10 rounded-xl lg:h-8"
              onClick={onAddCharge}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add charge
            </Button>
          ) : null}
          {canPay ? (
            <Button size="sm" className="h-10 rounded-xl lg:h-8" onClick={onRecordPayment}>
              <IndianRupee className="h-4 w-4" aria-hidden="true" /> Record payment
            </Button>
          ) : null}
        </div>
      ) : null}

      {permissions.canViewDues ? (
        <section className="space-y-3" aria-label="Invoices">
          <SectionTitle
            icon={FileText}
            title="Invoices"
            action={
              <Button asChild variant="ghost" size="sm" className="h-10 rounded-xl lg:h-8">
                <Link {...studentInvoicesLink(area)} onClick={onNavigateToProperty}>
                  All invoices <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            }
          />
          {invoicesQ.isLoading ? (
            <ListSkeleton />
          ) : invoicesQ.isError || !inv ? (
            <DetailSectionError
              message="We couldn't load invoices."
              onRetry={() => void invoicesQ.refetch()}
            />
          ) : inv.rows.length === 0 ? (
            <DetailEmpty
              icon={ReceiptIndianRupee}
              title="No invoices yet"
              description="Rent invoices appear once a stay starts; opening dues and one-off charges appear as soon as they're added."
            />
          ) : (
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
              {inv.rows.map((i) => {
                const isOneOff = i.fee_plan_id === null;
                const period =
                  i.billing_period_start && i.billing_period_end
                    ? `${formatIstDate(i.billing_period_start)} – ${formatIstDate(i.billing_period_end)}`
                    : null;
                return (
                  <li
                    key={i.id}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-foreground">
                          {i.invoice_number}
                        </span>
                        <InvoiceStatusPill status={i.status} />
                        {isOneOff ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                            One-off / opening dues
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[
                          `Due ${formatIstDate(i.due_date)}`,
                          period,
                          isOneOff && i.notes ? i.notes : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <div className="shrink-0 text-left sm:text-right">
                      <p
                        className={cn(
                          "text-sm font-semibold tabular-nums",
                          i.balance_paise > 0 && i.status !== "VOID"
                            ? "text-destructive"
                            : "text-foreground",
                          i.status === "VOID" && "line-through",
                        )}
                      >
                        {i.balance_paise > 0
                          ? `${formatRupees(i.balance_paise)} due`
                          : formatRupees(i.total_paise)}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatRupees(i.paid_paise)} paid of {formatRupees(i.total_paise)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {inv && inv.total > inv.rows.length ? (
            <p className="text-xs text-muted-foreground">
              Showing the latest {INVOICE_LIST_LIMIT} of {inv.total} invoices.
            </p>
          ) : null}
        </section>
      ) : null}

      {permissions.canViewPayments ? (
        <section className="space-y-3" aria-label="Payments">
          <SectionTitle
            icon={Wallet}
            title="Payments"
            action={
              <Button asChild variant="ghost" size="sm" className="h-10 rounded-xl lg:h-8">
                <Link {...studentPaymentsLink(area)} onClick={onNavigateToProperty}>
                  All payments <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            }
          />
          {paymentsQ.isLoading ? (
            <ListSkeleton />
          ) : paymentsQ.isError || !paymentsQ.data ? (
            <DetailSectionError
              message="We couldn't load payments."
              onRetry={() => void paymentsQ.refetch()}
            />
          ) : paymentsQ.data.rows.length === 0 ? (
            <DetailEmpty icon={Wallet} title="No payments yet" />
          ) : (
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
              {paymentsQ.data.rows.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-foreground">
                        {p.payment_number}
                      </span>
                      <PaymentStatusPill status={p.status} />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {[
                        formatIstDate(p.paid_at ?? p.created_at),
                        titleCase(p.mode),
                        p.offline_reference ? `Ref ${p.offline_reference}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <p
                    className={cn(
                      "shrink-0 text-sm font-semibold tabular-nums",
                      p.status === "CAPTURED" ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {formatRupees(p.amount_paise)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {paymentsQ.data && paymentsQ.data.total > paymentsQ.data.rows.length ? (
            <p className="text-xs text-muted-foreground">
              Showing the latest {PAYMENT_LIST_LIMIT} of {paymentsQ.data.total} payments.
            </p>
          ) : null}
        </section>
      ) : null}

      {permissions.canViewPayments ? (
        <section className="space-y-3" aria-label="Deposit ledger">
          <SectionTitle
            icon={PiggyBank}
            title="Security deposit"
            action={
              depositQ.data ? (
                <span className="text-sm text-muted-foreground">
                  Balance{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {formatRupees(depositQ.data.balancePaise)}
                  </span>
                </span>
              ) : null
            }
          />
          {depositQ.isLoading ? (
            <ListSkeleton />
          ) : depositQ.isError || !depositQ.data ? (
            <DetailSectionError
              message="We couldn't load the deposit ledger."
              onRetry={() => void depositQ.refetch()}
            />
          ) : depositQ.data.rows.length === 0 ? (
            <DetailEmpty icon={PiggyBank} title="No deposit entries yet" />
          ) : (
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
              {depositQ.data.rows.slice(0, 10).map((e) => {
                const isCredit = e.direction === "CREDIT";
                return (
                  <li key={e.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {titleCase(e.entry_type)}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[formatIstDate(e.created_at), e.description].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <p
                      className={cn(
                        "shrink-0 text-sm font-semibold tabular-nums",
                        isCredit ? "text-success" : "text-destructive",
                      )}
                    >
                      {isCredit ? "+" : "−"}
                      {formatRupees(e.amount_paise)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          {depositQ.data && depositQ.data.rows.length > 10 ? (
            <p className="text-xs text-muted-foreground">
              Showing the latest 10 of {depositQ.data.rows.length} entries.
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
