import type { ReactNode } from "react";
import {
  BedDouble,
  CalendarCheck,
  CircleAlert,
  CircleCheck,
  ShieldCheck,
  Wallet,
} from "lucide-react";

import { formatIstDate } from "@/lib/ist";
import { formatRupees } from "@/lib/student-placement";
import type {
  StudentAllocationRow,
  useStudentAttendance,
  useStudentInvoices,
  useStudentKycDocs,
  useStudentPayments,
} from "@/lib/student-detail";
import type { StudentDetailPermissions } from "@/lib/student-detail-access";
import { cn, type SemanticTone } from "@/lib/utils";

import { summarizeKyc } from "./student-detail-display";
import { DetailKpiTile } from "./StudentDetailUi";

/**
 * Columns by tile count, from the row's own width (container query), so the
 * same row fits the admin page, the Warden screen and a phone. In the
 * 2-column layout an odd last tile spans both columns: no orphan gap.
 */
const GRID_COLS: Record<number, string> = {
  1: "",
  2: "grid-cols-2",
  3: "grid-cols-2 @2xl:grid-cols-3 [&>*:last-child:nth-child(odd)]:col-span-2 @2xl:[&>*:last-child:nth-child(odd)]:col-span-1",
  4: "grid-cols-2 @3xl:grid-cols-4",
  5: "grid-cols-2 @4xl:grid-cols-5 [&>*:last-child:nth-child(odd)]:col-span-2 @4xl:[&>*:last-child:nth-child(odd)]:col-span-1",
};

const STAY_STATUS_CAPTION: Record<string, string> = {
  PENDING_AGREEMENT: "Bed held — agreement pending",
  PENDING_PAYMENT: "Bed held — first payment pending",
  NOTICE_GIVEN: "On notice",
  MOVE_OUT_INSPECTION: "Move-out inspection",
};

function attendanceTone(pct: number | null): SemanticTone {
  if (pct === null) return "muted";
  if (pct >= 85) return "success";
  if (pct >= 70) return "warning";
  return "destructive";
}

/**
 * The profile's KPI row. Finance and attendance tiles are shown only when the
 * caller can read that data (an RLS-hidden table would read as a fake zero);
 * a failed load shows an em dash, never 0.
 */
export function StudentDetailKpis({
  permissions,
  stay,
  staysLoading,
  invoicesQ,
  paymentsQ,
  attendanceQ,
  kycQ,
}: {
  permissions: StudentDetailPermissions;
  stay: StudentAllocationRow | null;
  staysLoading: boolean;
  invoicesQ: ReturnType<typeof useStudentInvoices>;
  paymentsQ: ReturnType<typeof useStudentPayments>;
  attendanceQ: ReturnType<typeof useStudentAttendance>;
  kycQ: ReturnType<typeof useStudentKycDocs>;
}) {
  const tiles: ReactNode[] = [];

  if (permissions.canViewDues) {
    const inv = invoicesQ.data;
    const dues = inv?.duesPaise ?? null;
    tiles.push(
      <DetailKpiTile
        key="dues"
        icon={dues !== null && dues > 0 ? CircleAlert : CircleCheck}
        tone={dues === null ? "muted" : dues > 0 ? "destructive" : "success"}
        label="Dues outstanding"
        value={dues === null ? null : formatRupees(dues)}
        isLoading={invoicesQ.isLoading}
        caption={
          invoicesQ.isError
            ? "Couldn't load dues"
            : !inv
              ? "Open invoices"
              : dues && dues > 0
                ? `${inv.owedCount} open invoice${inv.owedCount === 1 ? "" : "s"}`
                : inv.total > 0
                  ? "All invoices paid"
                  : "Nothing billed yet"
        }
      />,
    );
  }

  if (permissions.canViewPayments) {
    const pay = paymentsQ.data;
    tiles.push(
      <DetailKpiTile
        key="paid"
        icon={Wallet}
        tone={pay ? "success" : "muted"}
        label="Total received"
        value={pay ? formatRupees(pay.totalPaise) : null}
        isLoading={paymentsQ.isLoading}
        caption={
          paymentsQ.isError
            ? "Couldn't load payments"
            : pay
              ? `${formatRupees(pay.thisYearPaise)} since ${formatIstDate(pay.fyStart)}`
              : "Successful payments"
        }
      />,
    );
  }

  if (permissions.canViewAttendance) {
    const att = attendanceQ.data;
    const pct = att?.pct ?? null;
    tiles.push(
      <DetailKpiTile
        key="attendance"
        icon={CalendarCheck}
        tone={attendanceTone(pct)}
        label="Attendance"
        value={pct === null ? null : `${pct}%`}
        isLoading={attendanceQ.isLoading}
        caption={
          attendanceQ.isError
            ? "Couldn't load attendance"
            : !att
              ? "Last 30 days"
              : pct === null
                ? "No marks in the last 30 days"
                : `Last 30 days · ${att.counts.PRESENT + att.counts.LATE} attended · ${att.counts.ABSENT} absent`
        }
      />,
    );
  }

  const room = stay?.bed?.room?.room_number ?? null;
  const bed = stay?.bed?.code ?? null;
  const since = stay ? (stay.activated_at ?? stay.start_date) : null;
  tiles.push(
    <DetailKpiTile
      key="stay"
      icon={BedDouble}
      tone={stay ? "info" : "muted"}
      label="Stay"
      // The room is the headline; bed, block and since-date go in the caption.
      value={stay ? (room ? `Room ${room}` : bed ? `Bed ${bed}` : "Allocated") : "No bed"}
      isLoading={staysLoading}
      caption={
        stay
          ? [
              room && bed ? `Bed ${bed}` : null,
              stay.bed?.block?.name ? `Block ${stay.bed.block.name}` : null,
              STAY_STATUS_CAPTION[stay.status] ?? (since ? `Since ${formatIstDate(since)}` : null),
            ]
              .filter(Boolean)
              .join(" · ") || "Current stay"
          : "Not allocated"
      }
    />,
  );

  if (permissions.canViewKyc) {
    const kyc = kycQ.data ? summarizeKyc(kycQ.data) : null;
    tiles.push(
      <DetailKpiTile
        key="kyc"
        icon={kyc?.icon ?? ShieldCheck}
        tone={kyc?.tone ?? "muted"}
        label="KYC documents"
        value={kyc ? (kyc.total === 0 ? "None" : `${kyc.verified} / ${kyc.total}`) : null}
        isLoading={kycQ.isLoading}
        caption={
          kycQ.isError
            ? "Couldn't load documents"
            : !kyc
              ? "Verified documents"
              : kyc.total === 0
                ? "Nothing uploaded yet"
                : `Verified of uploaded · ${kyc.label}`
        }
      />,
    );
  }

  return (
    <div className="@container">
      <div className={cn("grid gap-3 sm:gap-4", GRID_COLS[tiles.length] ?? GRID_COLS[5])}>
        {tiles}
      </div>
    </div>
  );
}
