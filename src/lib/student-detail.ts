import { useQuery, type QueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { invalidateStudentsTab } from "@/lib/property-students";
import { BED_HOLDING } from "@/lib/rooms-beds";
import { usePropertyToday } from "@/lib/student-placement";

/**
 * Data for one student's profile page (the shared student detail workspace).
 * Plain RLS reads, each bounded. The student row stays under ["student", id]
 * and the per-student sections live under ["student", id, ...], so the
 * students realtime hook (useStudentsRealtime) and `invalidateStudentDetail`
 * refresh all of them; allocations keep the ["student-allocations", id] key
 * that invalidateStudentsTab / the move-out wizard already refresh.
 */

// Owed = still carrying a balance (same rule as the Students directory and the Finance tab).
export const OWED_INVOICE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "OVERDUE", "PARTIALLY_REFUNDED"];

export const ATTENDANCE_WINDOW_DAYS = 30;

const STUDENT_COLUMNS =
  "id, tenant_id, property_id, profile_id, full_name, admission_number, phone, email, date_of_birth, gender, is_minor, academic_institute, course_name, academic_year, status, portal_access_enabled, joined_at, moved_out_at, created_at, deleted_at";

/** After a mutation on this student: the Students tab caches plus this profile's own sections. */
export function invalidateStudentDetail(qc: QueryClient, studentId: string, propertyId: string) {
  return Promise.all([
    invalidateStudentsTab(qc, propertyId),
    qc.invalidateQueries({ queryKey: ["student", studentId] }),
    qc.invalidateQueries({ queryKey: ["student-guardians", studentId] }),
    qc.invalidateQueries({ queryKey: ["student-docs-status", studentId] }),
  ]);
}

export function useStudentDetail(studentId: string) {
  return useQuery({
    queryKey: ["student", studentId],
    enabled: !!studentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select(STUDENT_COLUMNS)
        .eq("id", studentId)
        .maybeSingle();
      if (error) throw new Error("We couldn't load this student. Please try again.");
      return data;
    },
  });
}

export type StudentDetailRow = NonNullable<ReturnType<typeof useStudentDetail>["data"]>;

export interface StudentAllocationRow {
  id: string;
  status: string;
  start_date: string;
  expected_end_date: string | null;
  actual_end_date: string | null;
  activated_at: string | null;
  notice_given_at: string | null;
  requested_move_out_date: string | null;
  closed_at: string | null;
  created_at: string;
  fee_plan_id: string | null;
  rent_snapshot_paise: number;
  deposit_snapshot_paise: number;
  bed: {
    code: string;
    room: { room_number: string } | null;
    floor: { name: string; floor_number: number | null } | null;
    block: { name: string } | null;
  } | null;
}

export function useStudentAllocations(studentId: string) {
  return useQuery({
    queryKey: ["student-allocations", studentId],
    enabled: !!studentId,
    queryFn: async (): Promise<StudentAllocationRow[]> => {
      const { data, error } = await supabase
        .from("allocations")
        .select(
          `id, status, start_date, expected_end_date, actual_end_date, activated_at, notice_given_at,
          requested_move_out_date, closed_at, created_at, fee_plan_id, rent_snapshot_paise,
          deposit_snapshot_paise,
          bed:beds(code, room:rooms(room_number), floor:floors(name, floor_number), block:blocks(name))`,
        )
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw new Error("We couldn't load the stay history. Please try again.");
      return data ?? [];
    },
  });
}

/** The bed-holding stay (pending agreement / payment, live stay), if any. */
export function currentStay(allocations: StudentAllocationRow[] | undefined) {
  return allocations?.find((a) => BED_HOLDING.includes(a.status)) ?? null;
}

/** "Block A · Floor 1 · Room 101 · Bed B1" (only the parts that exist). */
export function stayLocation(bed: StudentAllocationRow["bed"]): string | null {
  if (!bed) return null;
  return [
    bed.block?.name && `Block ${bed.block.name}`,
    bed.floor?.name ?? (bed.floor?.floor_number != null ? `Floor ${bed.floor.floor_number}` : null),
    bed.room?.room_number && `Room ${bed.room.room_number}`,
    `Bed ${bed.code}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * allocations.fee_plan_id has no declared FK to fee_plans (PostgREST can't
 * embed it), so plan names are a separate lookup — same pattern
 * generateFirstInvoiceForAllocation uses server-side for the same column.
 */
export function useAllocationFeePlans(feePlanIds: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["student-allocation-fee-plans", feePlanIds],
    enabled: enabled && feePlanIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("fee_plans")
        .select("id, name, code")
        .in("id", feePlanIds);
      if (error) throw new Error("We couldn't load the fee plans.");
      return data ?? [];
    },
  });
}

export interface KycDocRow {
  id: string;
  document_type: string;
  verification_status: string;
  rejection_reason: string | null;
}

/**
 * The student's KYC documents. Shares KycStatus's ["student-docs-status", id]
 * key and row shape, so a KYC decision there refreshes the KPI here.
 */
export function useStudentKycDocs(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student-docs-status", studentId],
    enabled: enabled && !!studentId,
    queryFn: async (): Promise<KycDocRow[]> => {
      const { data, error } = await supabase
        .from("documents")
        .select("id, document_type, verification_status, rejection_reason")
        .eq("owner_type", "STUDENT")
        .eq("owner_id", studentId)
        .is("deleted_at", null);
      if (error) throw new Error("We couldn't load KYC documents.");
      return data ?? [];
    },
  });
}

/** The guardian flagged as emergency contact (admission sets it on the primary guardian). */
export function useStudentEmergencyContact(studentId: string) {
  return useQuery({
    queryKey: ["student-guardians", studentId, "emergency"],
    enabled: !!studentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_guardians")
        .select("relationship, guardian:guardians(full_name, phone)")
        .eq("student_id", studentId)
        .eq("is_emergency_contact", true)
        .is("unlinked_at", null)
        .order("is_primary", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("We couldn't load the emergency contact.");
      return data?.guardian
        ? {
            name: data.guardian.full_name,
            phone: data.guardian.phone,
            relationship: data.relationship || null,
          }
        : null;
    },
  });
}

export interface StudentInvoiceRow {
  id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  status: string;
  total_paise: number;
  paid_paise: number;
  balance_paise: number;
  notes: string | null;
  fee_plan_id: string | null;
  billing_period_start: string | null;
  billing_period_end: string | null;
}

export const INVOICE_LIST_LIMIT = 100;

/** The student's invoices, newest first (bounded), plus what they still owe across them. */
export function useStudentInvoices(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student", studentId, "invoices"],
    enabled: enabled && !!studentId,
    queryFn: async () => {
      const [listRes, owedRes] = await Promise.all([
        supabase
          .from("invoices")
          .select(
            "id, invoice_number, issue_date, due_date, status, total_paise, paid_paise, balance_paise, notes, fee_plan_id, billing_period_start, billing_period_end",
            { count: "exact" },
          )
          .eq("student_id", studentId)
          .is("deleted_at", null)
          .neq("status", "DRAFT")
          .order("issue_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(INVOICE_LIST_LIMIT),
        // Dues across ALL owed invoices, not just the listed page.
        supabase
          .from("invoices")
          .select("balance_paise")
          .eq("student_id", studentId)
          .is("deleted_at", null)
          .in("status", OWED_INVOICE_STATUSES)
          .gt("balance_paise", 0),
      ]);
      if (listRes.error || owedRes.error) {
        throw new Error("We couldn't load invoices. Please try again.");
      }
      const owed = owedRes.data ?? [];
      return {
        rows: (listRes.data ?? []) as StudentInvoiceRow[],
        total: listRes.count ?? 0,
        duesPaise: owed.reduce((sum, i) => sum + i.balance_paise, 0),
        owedCount: owed.length,
      };
    },
  });
}

export interface StudentPaymentRow {
  id: string;
  payment_number: string;
  amount_paise: number;
  mode: string;
  status: string;
  paid_at: string | null;
  created_at: string;
  offline_reference: string | null;
}

export const PAYMENT_LIST_LIMIT = 100;

/** April 1 of the Indian financial year containing `today` ("YYYY-MM-DD"). */
export function financialYearStart(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return `${month >= 4 ? year : year - 1}-04-01`;
}

/**
 * The student's payments, newest first (bounded), plus received totals. Only
 * CAPTURED payments count as received (sumReceivedPaise's rule); the totals are
 * computed in their own query over every captured payment, not the listed page.
 */
export function useStudentPayments(studentId: string, propertyId: string, enabled: boolean) {
  const today = usePropertyToday(propertyId);
  const fyStart = financialYearStart(today);
  return useQuery({
    queryKey: ["student", studentId, "payments", fyStart],
    enabled: enabled && !!studentId,
    queryFn: async () => {
      const [listRes, capturedRes] = await Promise.all([
        supabase
          .from("payments")
          .select(
            "id, payment_number, amount_paise, mode, status, paid_at, created_at, offline_reference",
            { count: "exact" },
          )
          .eq("student_id", studentId)
          .order("created_at", { ascending: false })
          .limit(PAYMENT_LIST_LIMIT),
        supabase
          .from("payments")
          .select("amount_paise, paid_at, created_at")
          .eq("student_id", studentId)
          .eq("status", "CAPTURED")
          .limit(5000),
      ]);
      if (listRes.error || capturedRes.error) {
        throw new Error("We couldn't load payments. Please try again.");
      }
      // Financial year boundary in IST (the app's money dates are IST).
      const fyStartMs = new Date(`${fyStart}T00:00:00+05:30`).getTime();
      let totalPaise = 0;
      let thisYearPaise = 0;
      for (const p of capturedRes.data ?? []) {
        totalPaise += p.amount_paise;
        const at = new Date(p.paid_at ?? p.created_at).getTime();
        if (at >= fyStartMs) thisYearPaise += p.amount_paise;
      }
      return {
        rows: (listRes.data ?? []) as StudentPaymentRow[],
        total: listRes.count ?? 0,
        totalPaise,
        thisYearPaise,
        fyStart,
      };
    },
  });
}

export interface DepositEntryRow {
  id: string;
  entry_type: string;
  direction: string;
  amount_paise: number;
  description: string;
  created_at: string;
}

/** Deposit ledger for the student (payments_view RLS), newest first, with the running balance. */
export function useStudentDepositLedger(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student", studentId, "deposit-ledger"],
    enabled: enabled && !!studentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("deposit_ledger_entries")
        .select("id, entry_type, direction, amount_paise, description, created_at")
        .eq("student_id", studentId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error("We couldn't load the deposit ledger.");
      const rows = (data ?? []) as DepositEntryRow[];
      const balancePaise = rows.reduce(
        (sum, e) => sum + (e.direction === "CREDIT" ? e.amount_paise : -e.amount_paise),
        0,
      );
      return { rows, balancePaise };
    },
  });
}

/** "YYYY-MM-DD" ± days, calendar arithmetic in UTC (no timezone drift). */
export function addIsoDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface StudentAttendanceDay {
  date: string;
  status: string;
  session: string;
  notes: string | null;
}

/**
 * The student's attendance over the last 30 property-local days: one status per
 * day (the DAILY session, else the latest-marked row — the same rule as the
 * Attendance workspace) and the pooled percentage
 * (Present + Late) / (Present + Late + Absent), null when nothing was marked.
 */
export function useStudentAttendance(studentId: string, propertyId: string, enabled: boolean) {
  const today = usePropertyToday(propertyId);
  const from = addIsoDays(today, -(ATTENDANCE_WINDOW_DAYS - 1));
  return useQuery({
    queryKey: ["student", studentId, "attendance", from, today],
    enabled: enabled && !!studentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance")
        .select("attendance_date, session, status, marked_at, notes")
        .eq("student_id", studentId)
        .gte("attendance_date", from)
        .lte("attendance_date", today)
        .order("attendance_date", { ascending: false })
        .limit(500);
      if (error) throw new Error("We couldn't load attendance. Please try again.");
      const byDay = new Map<string, (typeof data)[number]>();
      for (const r of data ?? []) {
        const prev = byDay.get(r.attendance_date);
        if (!prev) {
          byDay.set(r.attendance_date, r);
          continue;
        }
        if (prev.session === "DAILY") continue;
        if (r.session === "DAILY" || r.marked_at > prev.marked_at) byDay.set(r.attendance_date, r);
      }
      const days: StudentAttendanceDay[] = [...byDay.values()]
        .sort((a, b) => (a.attendance_date < b.attendance_date ? 1 : -1))
        .map((r) => ({
          date: r.attendance_date,
          status: r.status,
          session: r.session,
          notes: r.notes,
        }));
      const counts = { PRESENT: 0, ABSENT: 0, LATE: 0, ON_LEAVE: 0, OTHER: 0 };
      for (const d of days) {
        if (d.status === "PRESENT" || d.status === "ABSENT" || d.status === "LATE") {
          counts[d.status] += 1;
        } else if (d.status === "ON_LEAVE") counts.ON_LEAVE += 1;
        else counts.OTHER += 1;
      }
      const base = counts.PRESENT + counts.LATE + counts.ABSENT;
      return {
        from,
        to: today,
        days,
        counts,
        pct: base > 0 ? Math.round(((counts.PRESENT + counts.LATE) / base) * 100) : null,
      };
    },
  });
}

export interface StudentComplaintRow {
  id: string;
  complaint_number: string;
  title: string;
  status: string;
  priority: string;
  category_name: string | null;
  created_at: string;
  resolved_at: string | null;
  sla_breached_at: string | null;
}

export const COMPLAINT_LIST_LIMIT = 50;

/**
 * The student's complaints from v_complaints_feed. Anonymous complaints are
 * never listed: showing one on the student's own profile would reveal who
 * raised it, which the feed view exists to prevent.
 */
export function useStudentComplaints(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student", studentId, "complaints"],
    enabled: enabled && !!studentId,
    queryFn: async () => {
      const { data, error, count } = await supabase
        .from("v_complaints_feed")
        .select(
          "id, complaint_number, title, status, priority, category_name, created_at, resolved_at, sla_breached_at",
          { count: "exact" },
        )
        .eq("student_id", studentId)
        .eq("is_anonymous", false)
        .order("created_at", { ascending: false })
        .limit(COMPLAINT_LIST_LIMIT);
      if (error) throw new Error("We couldn't load complaints. Please try again.");
      const rows = (data ?? []).flatMap((c): StudentComplaintRow[] =>
        c.id && c.created_at
          ? [
              {
                id: c.id,
                complaint_number: c.complaint_number ?? "—",
                title: c.title ?? "Untitled complaint",
                status: c.status ?? "OPEN",
                priority: c.priority ?? "MEDIUM",
                category_name: c.category_name,
                created_at: c.created_at,
                resolved_at: c.resolved_at,
                sla_breached_at: c.sla_breached_at,
              },
            ]
          : [],
      );
      return { rows, total: count ?? rows.length };
    },
  });
}
