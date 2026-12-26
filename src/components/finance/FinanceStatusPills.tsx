import {
  AlertTriangle,
  Archive,
  Ban,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  Clock,
  FilePen,
  Loader,
  ShieldCheck,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { INVOICE_STATUS_LABEL as L } from "@/lib/invoice-display";
import { avatarTone, humanize, initials } from "@/lib/property-finance";
import { cn } from "@/lib/utils";

/**
 * Status pills for the Finance pages. Status is always colour + icon + text,
 * never colour alone, and uses the semantic status tokens (never the brand
 * gradient). Stored status values are unchanged — only the labels are friendlier.
 */
interface PillMeta {
  label: string;
  icon: LucideIcon;
  className: string;
}

const SUCCESS = "bg-success/10 text-success";
const WARNING = "bg-warning/10 text-warning";
const INFO = "bg-info/10 text-info";
const DANGER = "bg-destructive/10 text-destructive";
const MUTED = "bg-muted text-muted-foreground";

const INVOICE_PILL: Record<string, PillMeta> = {
  DRAFT: { label: L.DRAFT, icon: FilePen, className: MUTED },
  ISSUED: { label: L.ISSUED, icon: Clock, className: INFO },
  PARTIALLY_PAID: { label: L.PARTIALLY_PAID, icon: CircleDashed, className: WARNING },
  PAID: { label: L.PAID, icon: CircleCheck, className: SUCCESS },
  OVERDUE: { label: L.OVERDUE, icon: AlertTriangle, className: DANGER },
  VOID: { label: L.VOID, icon: Ban, className: MUTED },
  PARTIALLY_REFUNDED: { label: L.PARTIALLY_REFUNDED, icon: Undo2, className: WARNING },
  REFUNDED: { label: L.REFUNDED, icon: Undo2, className: MUTED },
};

const PAYMENT_PILL: Record<string, PillMeta> = {
  CAPTURED: { label: "Successful", icon: CircleCheck, className: SUCCESS },
  CREATED: { label: "Pending", icon: Clock, className: WARNING },
  PENDING: { label: "Pending", icon: Clock, className: WARNING },
  AUTHORIZED: { label: "Authorized", icon: ShieldCheck, className: INFO },
  FAILED: { label: "Failed", icon: CircleX, className: DANGER },
  CANCELLED: { label: "Cancelled", icon: Ban, className: MUTED },
  PARTIALLY_REFUNDED: { label: "Partially refunded", icon: Undo2, className: WARNING },
  REFUNDED: { label: "Refunded", icon: Undo2, className: MUTED },
};

const REFUND_PILL: Record<string, PillMeta> = {
  DRAFT: { label: "Draft", icon: FilePen, className: MUTED },
  PENDING_VERIFICATION: { label: "Awaiting clearance", icon: Clock, className: WARNING },
  PENDING_APPROVAL: { label: "Awaiting approval", icon: Clock, className: WARNING },
  APPROVED: { label: "Approved", icon: ShieldCheck, className: INFO },
  PROCESSING: { label: "Processing", icon: Loader, className: INFO },
  COMPLETED: { label: "Completed", icon: CircleCheck, className: SUCCESS },
  REJECTED: { label: "Rejected", icon: CircleX, className: DANGER },
  FAILED: { label: "Failed", icon: CircleX, className: DANGER },
  CANCELLED: { label: "Cancelled", icon: Ban, className: MUTED },
};

const FEE_PLAN_PILL: Record<string, PillMeta> = {
  DRAFT: { label: "Draft", icon: FilePen, className: INFO },
  ACTIVE: { label: "Active", icon: CircleCheck, className: SUCCESS },
  INACTIVE: { label: "Inactive", icon: CircleSlash, className: MUTED },
  ARCHIVED: { label: "Archived", icon: Archive, className: MUTED },
};

function Pill({ meta, className }: { meta: PillMeta; className?: string }) {
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        meta.className,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function fallback(status: string): PillMeta {
  return { label: humanize(status), icon: Clock, className: MUTED };
}

export function InvoiceStatusPill({ status, className }: { status: string; className?: string }) {
  return <Pill meta={INVOICE_PILL[status] ?? fallback(status)} className={className} />;
}

export function PaymentStatusPill({ status, className }: { status: string; className?: string }) {
  return <Pill meta={PAYMENT_PILL[status] ?? fallback(status)} className={className} />;
}

export function RefundStatusPill({ status, className }: { status: string; className?: string }) {
  return <Pill meta={REFUND_PILL[status] ?? fallback(status)} className={className} />;
}

export function FeePlanStatusPill({ status, className }: { status: string; className?: string }) {
  return <Pill meta={FEE_PLAN_PILL[status] ?? fallback(status)} className={className} />;
}

/** Avatar + name cell shared by the invoice, payment and refund tables. */
export function ResidentAvatar({ id, name }: { id: string; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
          avatarTone(id),
        )}
        aria-hidden="true"
      >
        {initials(name)}
      </span>
      <span className="max-w-[170px] truncate font-medium text-foreground" title={name}>
        {name}
      </span>
    </span>
  );
}
