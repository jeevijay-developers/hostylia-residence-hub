import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowRightLeft,
  BedSingle,
  Check,
  ChevronDown,
  ChevronsUpDown,
  History,
  Settings2,
} from "lucide-react";

import type { BedTile } from "@/components/hostel/BedGrid";
import { BedStatusInline } from "@/components/hostel/BedStatusInline";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { BED_ELIGIBLE_STUDENT_STATUSES, studentBedAction } from "@/lib/allocation-eligibility";
import { formatBedLabel } from "@/lib/bed-label";
import { listActiveFeePlansForAllocation } from "@/lib/finance.functions";
import { localDateInTimezone, usePropertyTimezone } from "@/lib/ops";
import { invalidateStudentsTab } from "@/lib/property-students";
import { createAllocation, swapAllocationBed } from "@/lib/student.functions";
import { cn } from "@/lib/utils";

// Matches uidx_allocations_active_student (see student.functions.ts) — the
// statuses that count as a student's current, not-yet-closed stay. A student
// picked in the Allocate Bed dialog who already sits in one of these gets
// routed to Swap instead of a second allocation.
const OPEN_ALLOCATION_STATUSES = [
  "PENDING_AGREEMENT",
  "PENDING_PAYMENT",
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVE_OUT_INSPECTION",
];

/** Status badge text in the student picker (APPLICANT / VERIFIED show no badge). */
const PICKER_STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Active",
  NOTICE_GIVEN: "Notice given",
  MOVED_OUT: "Moved out",
};

const ALLOCATION_STUDENTS_PAGE_SIZE = 20;
const PICKER_BEDS_PAGE_SIZE = 20;

function ilikeToken(value: string): string {
  return value.replace(/[%_,.()]/g, "").trim();
}

/** Rupees as typed in a money field → integer paise; null when empty or not a valid amount. */
function rupeesToPaise(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const rupees = Number(trimmed);
  if (!Number.isFinite(rupees) || rupees < 0) return null;
  return Math.round(rupees * 100);
}

function paiseToRupeesInput(paise: number | null): string {
  return paise === null ? "" : String(paise / 100);
}

/** A number input keeps "05" as typed (React sees it as equal to 5); drop leading zeros
 * ("0.5" and a lone "0" are left alone). */
function stripLeadingZeros(value: string): string {
  return value.replace(/^(-?)0+(?=\d)/, "$1");
}

/** Debounces a search box by 300 ms; the page is reset whenever the term settles. */
function useDebouncedSearch(onSettle: () => void) {
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  const onSettleRef = useRef(onSettle);
  onSettleRef.current = onSettle;
  useEffect(() => {
    if (value === debounced) return;
    const timer = window.setTimeout(() => {
      setDebounced(value);
      onSettleRef.current();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [value, debounced]);
  const reset = () => {
    setValue("");
    setDebounced("");
  };
  return { value, setValue, debounced, reset };
}

interface PickerStudent {
  id: string;
  full_name: string;
  admission_number: string;
  status: string;
}

export interface AllocateBedDialogProps {
  open: boolean;
  /** Called with `false` on cancel, after a successful allocate / swap, and after a bed-status change. */
  onOpenChange: (open: boolean) => void;
  propertyId: string | null;
  /** The bed chosen on a board. When set, no bed picker is shown (Allocation Board behaviour). */
  bed?: BedTile | null;
  /** Preselected student (e.g. `?student=` deep link). Cleared after the dialog is closed. */
  initialStudentId?: string;
  /** Bed-picker mode only: offer just this room's vacant beds. */
  room?: { id: string; roomNumber: string } | null;
  /** "swap": the student picker lists only students holding an open allocation (Change room). */
  intent?: "allocate" | "swap";
  /** With intent "swap": only students whose open allocation is in this room. */
  swapFromRoomId?: string | null;
  /** Load fee plans via listActiveFeePlansForAllocation (Warden — no fee_plans_view needed). */
  feePlansViaServerFn?: boolean;
  /** Gates "Allocate" — the `allocations_create` permission key. */
  canCreate?: boolean;
  /** Gates "Swap" — the `allocations_edit` permission key. */
  canEdit?: boolean;
  /** Gates "Manage status" (maintenance / blocked) — matches `rooms_beds_edit`. */
  canManageBedStatus?: boolean;
  /** Invalidate everything that shows beds / occupancy (called after any change made here). */
  onChanged: () => void;
}

/**
 * Allocate a vacant bed to a student, or — when the picked student already holds an
 * open allocation — swap them onto the bed (swap_allocation_bed keeps their agreement,
 * invoices and payments attached). Used by the Room Allocation workspace, with the bed
 * either fixed by the caller or picked here (optionally within one room).
 */
export function AllocateBedDialog({
  open,
  onOpenChange,
  propertyId,
  bed: fixedBed = null,
  initialStudentId,
  room = null,
  intent = "allocate",
  swapFromRoomId = null,
  feePlansViaServerFn = false,
  canCreate = true,
  canEdit = true,
  canManageBedStatus = true,
  onChanged,
}: AllocateBedDialogProps) {
  const qc = useQueryClient();
  const [studentPage, setStudentPage] = useState(0);
  const studentSearch = useDebouncedSearch(() => setStudentPage(0));
  const [bedPage, setBedPage] = useState(0);
  const bedSearch = useDebouncedSearch(() => setBedPage(0));

  // Property switch: drop the page and search in the same render, so no request is ever
  // made for the new property with the previous property's page number / search term.
  const [searchPropertyId, setSearchPropertyId] = useState(propertyId);
  if (searchPropertyId !== propertyId) {
    setSearchPropertyId(propertyId);
    setStudentPage(0);
    studentSearch.reset();
    setBedPage(0);
    bedSearch.reset();
  }

  const isPickerMode = !fixedBed;
  const swapOnly = intent === "swap";

  // Eligible = every student in this property who could plausibly need a
  // bed: not-yet-allocated applicants/verified students, returning residents
  // (MOVED_OUT — re-allocation, BED1), plus already allocated
  // ACTIVE/NOTICE_GIVEN students (picking one of those routes to the Swap
  // flow below instead of a second allocation). Excludes archived and
  // REJECTED students (restore them first).
  const studentsQ = useQuery({
    queryKey: swapOnly
      ? [
          "allocation-eligible-students",
          propertyId,
          "swap",
          swapFromRoomId,
          studentPage,
          studentSearch.debounced,
        ]
      : ["allocation-eligible-students", propertyId, studentPage, studentSearch.debounced],
    enabled: open && !!propertyId,
    queryFn: async (): Promise<{ rows: PickerStudent[]; total: number }> => {
      if (!propertyId) return { rows: [], total: 0 };
      const from = studentPage * ALLOCATION_STUDENTS_PAGE_SIZE;
      const to = from + ALLOCATION_STUDENTS_PAGE_SIZE - 1;
      const token = ilikeToken(studentSearch.debounced);
      if (swapOnly) {
        // Change room: only students who currently hold a bed (an open allocation).
        let query = supabase
          .from("allocations")
          .select("student_id, students!inner(id, full_name, admission_number, status)", {
            count: "exact",
          })
          .eq("property_id", propertyId)
          .in("status", OPEN_ALLOCATION_STATUSES)
          .is("deleted_at", null)
          .is("students.deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to);
        if (swapFromRoomId) query = query.eq("room_id", swapFromRoomId);
        if (token) {
          query = query.or(`full_name.ilike.%${token}%,admission_number.ilike.%${token}%`, {
            referencedTable: "students",
          });
        }
        const { data, error, count } = await query;
        if (error) throw error;
        return {
          rows: (data ?? []).map((row) => row.students),
          total: count ?? 0,
        };
      }
      let query = supabase
        .from("students")
        .select("id, full_name, admission_number, status", { count: "exact" })
        .eq("property_id", propertyId)
        .in("status", [...BED_ELIGIBLE_STUDENT_STATUSES])
        .is("deleted_at", null)
        .order("full_name")
        .range(from, to);
      if (token) {
        query = query.or(`full_name.ilike.%${token}%,admission_number.ilike.%${token}%`);
      }
      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  // Admin's own route keeps the original direct client query, unchanged. The Warden
  // reuse path goes through listActiveFeePlansForAllocation instead — same filters/
  // shape, just not gated on the fee_plans_view finance permission Warden doesn't
  // have by default (see that function's own comment).
  const listFeePlansFn = useServerFn(listActiveFeePlansForAllocation);
  const feePlansQ = useQuery({
    queryKey: ["allocation-fee-plans", propertyId],
    enabled: open && !!propertyId,
    queryFn: async () => {
      if (!propertyId) return [];
      if (feePlansViaServerFn) {
        return listFeePlansFn({ data: { property_id: propertyId } });
      }
      const { data } = await supabase
        .from("fee_plans")
        .select("id, name, code")
        .eq("property_id", propertyId)
        .eq("status", "ACTIVE")
        .is("deleted_at", null)
        .order("name");
      return data ?? [];
    },
  });

  // Bed picker (no bed fixed by the caller): vacant beds in active rooms, optionally one room.
  const roomId = room?.id ?? null;
  const pickerBedsQ = useQuery({
    queryKey: [
      "allocation-beds",
      "vacant-picker",
      propertyId,
      roomId,
      bedPage,
      bedSearch.debounced,
    ],
    enabled: open && isPickerMode && !!propertyId,
    queryFn: async (): Promise<{ rows: BedTile[]; total: number }> => {
      if (!propertyId) return { rows: [], total: 0 };
      const from = bedPage * PICKER_BEDS_PAGE_SIZE;
      let query = supabase
        .from("beds")
        .select("id, code, room_id, rooms!inner(room_number)", { count: "exact" })
        .eq("property_id", propertyId)
        .eq("status", "VACANT")
        .is("deleted_at", null)
        .eq("rooms.status", "ACTIVE")
        .is("rooms.deleted_at", null)
        // `code` repeats across rooms (every room has its own B1 …); `id` makes paging stable.
        .order("code")
        .order("id")
        .range(from, from + PICKER_BEDS_PAGE_SIZE - 1);
      if (roomId) query = query.eq("room_id", roomId);
      const token = ilikeToken(bedSearch.debounced);
      if (token) {
        const { data: rooms, error: roomsError } = await supabase
          .from("rooms")
          .select("id")
          .eq("property_id", propertyId)
          .is("deleted_at", null)
          .ilike("room_number", `%${token}%`)
          .limit(100);
        if (roomsError) throw roomsError;
        const roomIds = (rooms ?? []).map((r) => r.id);
        query = query.or(
          [
            `code.ilike.%${token}%`,
            ...(roomIds.length ? [`room_id.in.(${roomIds.join(",")})`] : []),
          ].join(","),
        );
      }
      const { data, error, count } = await query;
      if (error) throw error;
      return {
        total: count ?? 0,
        rows: (data ?? []).map((b) => ({
          id: b.id,
          code: b.code,
          status: "VACANT" as const,
          roomNumber: b.rooms.room_number,
        })),
      };
    },
  });

  const [pickedBed, setPickedBed] = useState<BedTile | null>(null);
  const [bedPickerOpen, setBedPickerOpen] = useState(false);
  const selectedBed = fixedBed ?? pickedBed;

  const [studentId, setStudentId] = useState(initialStudentId ?? "");
  const selectedOnPage = (studentsQ.data?.rows ?? []).some((s) => s.id === studentId);
  const selectedStudentQ = useQuery({
    queryKey: ["allocation-selected-student", studentId],
    enabled: open && !!studentId && !selectedOnPage,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select("id, full_name, admission_number, status")
        .eq("id", studentId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const selectedStudent: PickerStudent | null = studentId
    ? ((studentsQ.data?.rows ?? []).find((s) => s.id === studentId) ??
      selectedStudentQ.data ??
      null)
    : null;
  // A returning resident (moved out, or a live status left without a bed). Only meaningful while
  // they hold no open allocation — with one, the dialog switches to Swap below.
  const isReallocation =
    selectedStudent !== null && studentBedAction(selectedStudent.status, false) === "reallocate";
  const [studentPickerOpen, setStudentPickerOpen] = useState(false);
  const [statusPanelOpen, setStatusPanelOpen] = useState(false);
  // Idempotency key (fn_allocate_student_bed, BED1), bound to the exact request it was first sent
  // with: retrying the SAME request resends it, so a lost response can't allocate twice; any change
  // (student, bed, fee plan, date, amounts) gets a fresh key, because the RPC refuses an old key
  // with a changed request. Cleared after each success / reset.
  const requestKeyRef = useRef<{ id: string; signature: string } | null>(null);
  function requestKeyFor(signature: string): string {
    const current = requestKeyRef.current;
    if (current && current.signature === signature) return current.id;
    const next = { id: crypto.randomUUID(), signature };
    requestKeyRef.current = next;
    return next.id;
  }
  const [feePlanId, setFeePlanId] = useState("");
  // Rupees as typed. Seeded from the fee plan / room (below); empty when neither has a value.
  const [rentInput, setRentInput] = useState("");
  const [depositInput, setDepositInput] = useState("");
  const rentPaise = rupeesToPaise(rentInput);
  const depositPaise = rupeesToPaise(depositInput);
  // null = not picked by the user yet → the property-local "today".
  const [startDateInput, setStartDateInput] = useState<string | null>(null);
  const timezoneQ = usePropertyTimezone(propertyId ?? null);
  const startDate = startDateInput ?? localDateInTimezone(timezoneQ.data);

  // Rent/deposit seeds. The selected fee plan's RENT / DEPOSIT components win; the room's
  // base rent is the fallback for rent. Fee plan components are RLS-gated on fee-plan view
  // access, so a Warden without it gets no rows here and falls back to the room rent.
  const selectedBedId = selectedBed?.id ?? null;
  const bedRentQ = useQuery({
    queryKey: ["allocation-bed-rent", selectedBedId],
    enabled: !!selectedBedId,
    queryFn: async () => {
      if (!selectedBedId) return null;
      const { data, error } = await supabase
        .from("beds")
        .select("rooms(base_rent_paise)")
        .eq("id", selectedBedId)
        .maybeSingle();
      if (error) throw error;
      const bedRoom = data?.rooms as { base_rent_paise: number | null } | null | undefined;
      return bedRoom?.base_rent_paise ?? null;
    },
  });
  const planAmountsQ = useQuery({
    queryKey: ["allocation-fee-plan-amounts", feePlanId],
    enabled: !!feePlanId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("fee_plan_components")
        .select("component_type, amount_paise")
        .eq("fee_plan_id", feePlanId)
        .eq("is_active", true)
        .in("component_type", ["RENT", "DEPOSIT"]);
      if (error) throw error;
      const rows = data ?? [];
      const sum = (type: string) => {
        const matching = rows.filter((row) => row.component_type === type);
        return matching.length ? matching.reduce((acc, row) => acc + row.amount_paise, 0) : null;
      };
      return { rent: sum("RENT"), deposit: sum("DEPOSIT") };
    },
  });
  // A failed lookup counts as settled with no value (the field is then left for the user).
  const seedsReady =
    (!selectedBedId || !bedRentQ.isPending) && (!feePlanId || !planAmountsQ.isPending);
  const planRent = feePlanId ? (planAmountsQ.data?.rent ?? null) : null;
  const planDeposit = feePlanId ? (planAmountsQ.data?.deposit ?? null) : null;
  const roomRent = bedRentQ.data ?? null;
  // Whether the user has typed into a field since it was last seeded. Their value is never
  // replaced by a fallback (room rent) or by an empty seed; only an amount the picked fee plan
  // actually defines replaces it, since picking that plan is an explicit choice.
  const rentEditedRef = useRef(false);
  const depositEditedRef = useRef(false);
  // Re-seed when the bed or fee plan changes (or its amounts arrive). None of these change
  // while the user types, so their edits are not touched in between.
  useEffect(() => {
    if (!selectedBedId || !seedsReady) return;
    if (planRent !== null) {
      setRentInput(paiseToRupeesInput(planRent));
      rentEditedRef.current = false;
    } else if (!rentEditedRef.current) {
      setRentInput(paiseToRupeesInput(roomRent));
    }
    if (planDeposit !== null) {
      setDepositInput(paiseToRupeesInput(planDeposit));
      depositEditedRef.current = false;
    } else if (!depositEditedRef.current) {
      setDepositInput("");
    }
  }, [selectedBedId, feePlanId, seedsReady, planRent, planDeposit, roomRent]);

  function resetForm() {
    setPickedBed(null);
    setStudentId("");
    setFeePlanId("");
    setRentInput("");
    setDepositInput("");
    rentEditedRef.current = false;
    depositEditedRef.current = false;
    setStartDateInput(null);
    requestKeyRef.current = null;
  }

  function close() {
    resetForm();
    setStatusPanelOpen(false);
    onOpenChange(false);
  }

  const createFn = useServerFn(createAllocation);
  const create = useMutation({
    mutationFn: async () => {
      if (!selectedBed || !studentId) throw new Error("Pick bed + student");
      if (!feePlanId) throw new Error("Pick a fee plan — required to auto-generate invoices");
      if (rentPaise === null) throw new Error("Enter the monthly rent");
      if (depositPaise === null) throw new Error("Enter the security deposit");
      const request = {
        student_id: studentId,
        bed_id: selectedBed.id,
        fee_plan_id: feePlanId,
        start_date: startDate,
        rent_snapshot_paise: rentPaise,
        deposit_snapshot_paise: depositPaise,
        billing_cycle_day: 1,
        notice_period_days: 30,
      };
      return createFn({
        data: { ...request, client_request_id: requestKeyFor(JSON.stringify(request)) },
      });
    },
    onSuccess: (result) => {
      // replayed = an earlier attempt of this exact request had already gone through (its
      // response was lost); nothing new was written this time.
      toast.success(
        result.replayed
          ? "Already saved — your earlier attempt allocated this bed"
          : isReallocation
            ? "Bed re-allocated — agreement sent to student"
            : "Bed allocated — agreement sent to student",
      );
      onChanged();
      if (propertyId) void invalidateStudentsTab(qc, propertyId);
      qc.invalidateQueries({ queryKey: ["student", studentId] });
      close();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  // Looked up whenever a student is picked: if they already have an open allocation, the
  // dialog switches from "create a new allocation" to "swap their existing bed for this
  // one" — the DB's uidx_allocations_active_student would reject a second allocation
  // anyway, so this check keeps the UI from ever attempting one.
  const openAllocationQ = useQuery({
    queryKey: ["student-open-allocation", studentId],
    enabled: open && !!studentId,
    queryFn: async () => {
      const { data } = await supabase
        .from("allocations")
        .select(
          "id, status, start_date, rent_snapshot_paise, deposit_snapshot_paise, bed_id, beds(code, rooms(room_number))",
        )
        .eq("student_id", studentId)
        .in("status", OPEN_ALLOCATION_STATUSES)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    },
  });

  const swapFn = useServerFn(swapAllocationBed);
  const swap = useMutation({
    mutationFn: async () => {
      if (!selectedBed || !openAllocationQ.data) throw new Error("Pick bed + student");
      return swapFn({
        data: { allocation_id: openAllocationQ.data.id, new_bed_id: selectedBed.id },
      });
    },
    onSuccess: () => {
      toast.success(
        `Student moved to bed ${selectedBed ? formatBedLabel(selectedBed.roomNumber, selectedBed.code) : ""}`,
      );
      onChanged();
      qc.invalidateQueries({ queryKey: ["allocation-eligible-students"] });
      qc.invalidateQueries({ queryKey: ["student-open-allocation"] });
      close();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Swap failed"),
  });

  // Inline "Manage status" toggle (collapsed by default) — only for a bed picked on a board.
  const statusTrigger =
    canManageBedStatus && fixedBed ? (
      <Button
        type="button"
        variant="outline"
        className="w-full"
        aria-expanded={statusPanelOpen}
        onClick={() => setStatusPanelOpen((v) => !v)}
      >
        <Settings2 className="h-4 w-4" /> Manage status
        <ChevronDown
          className={cn("ml-auto h-4 w-4 transition-transform", statusPanelOpen && "rotate-180")}
        />
      </Button>
    ) : null;

  const openAlloc = openAllocationQ.data;
  const openAllocBed = openAlloc?.beds as {
    code: string;
    rooms: { room_number: string } | null;
  } | null;
  const selectedBedLabel = selectedBed
    ? formatBedLabel(selectedBed.roomNumber, selectedBed.code)
    : "";

  // Re-allocation only while the picked student holds no open allocation (else it is a Swap).
  const showReallocation = isReallocation && !openAlloc && !openAllocationQ.isLoading;
  const verb = showReallocation ? "Re-allocate" : "Allocate";
  const title = fixedBed
    ? `${verb} bed ${selectedBedLabel}`
    : swapOnly
      ? "Change room"
      : room
        ? `${verb} a bed in Room ${room.roomNumber}`
        : showReallocation
          ? "Re-allocate bed"
          : "New allocation";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Student</Label>
            <Popover open={studentPickerOpen} onOpenChange={setStudentPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={studentPickerOpen}
                  className="w-full justify-between font-normal"
                >
                  {studentId
                    ? selectedStudent
                      ? `${selectedStudent.full_name} • ${selectedStudent.admission_number}`
                      : "Selected student"
                    : swapOnly
                      ? "Select a resident"
                      : "Select a student"}
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
                <Command shouldFilter={false}>
                  <CommandInput
                    placeholder="Search by name or admission no…"
                    value={studentSearch.value}
                    onValueChange={studentSearch.setValue}
                  />
                  <CommandList>
                    <CommandEmpty>
                      {studentsQ.isLoading
                        ? "Loading…"
                        : swapOnly
                          ? "No resident with a bed found."
                          : "No student found."}
                    </CommandEmpty>
                    <CommandGroup>
                      {(studentsQ.data?.rows ?? []).map((s) => (
                        <CommandItem
                          key={s.id}
                          value={`${s.full_name} ${s.admission_number}`}
                          onSelect={() => {
                            setStudentId(s.id);
                            setStudentPickerOpen(false);
                          }}
                        >
                          <Check
                            className={cn(
                              "h-4 w-4",
                              studentId === s.id ? "opacity-100" : "opacity-0",
                            )}
                          />
                          {s.full_name} • {s.admission_number}
                          {s.status !== "APPLICANT" && s.status !== "VERIFIED" && (
                            <Badge variant="outline" className="ml-auto rounded-full text-xs">
                              {PICKER_STATUS_LABEL[s.status] ?? s.status}
                            </Badge>
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                  {(studentsQ.data?.total ?? 0) > ALLOCATION_STUDENTS_PAGE_SIZE && (
                    <PaginationBar
                      page={studentPage}
                      pageSize={ALLOCATION_STUDENTS_PAGE_SIZE}
                      total={studentsQ.data?.total ?? 0}
                      onPageChange={setStudentPage}
                    />
                  )}
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          {isPickerMode && (
            <div>
              <Label>{openAlloc ? "Move to bed" : "Bed"}</Label>
              <Popover open={bedPickerOpen} onOpenChange={setBedPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={bedPickerOpen}
                    className="w-full justify-between font-normal"
                  >
                    {selectedBed
                      ? selectedBedLabel
                      : room
                        ? `Select a vacant bed in Room ${room.roomNumber}`
                        : "Select a vacant bed"}
                    <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
                  <Command shouldFilter={false}>
                    <CommandInput
                      placeholder="Search by room or bed code…"
                      value={bedSearch.value}
                      onValueChange={bedSearch.setValue}
                    />
                    <CommandList>
                      <CommandEmpty>
                        {pickerBedsQ.isLoading
                          ? "Loading…"
                          : pickerBedsQ.isError
                            ? "Couldn't load vacant beds. Please try again."
                            : "No vacant bed found."}
                      </CommandEmpty>
                      <CommandGroup>
                        {(pickerBedsQ.data?.rows ?? []).map((b) => (
                          <CommandItem
                            key={b.id}
                            value={b.id}
                            onSelect={() => {
                              setPickedBed(b);
                              setBedPickerOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "h-4 w-4",
                                selectedBed?.id === b.id ? "opacity-100" : "opacity-0",
                              )}
                            />
                            <BedSingle className="h-4 w-4 text-muted-foreground" />
                            {formatBedLabel(b.roomNumber, b.code)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                    {(pickerBedsQ.data?.total ?? 0) > PICKER_BEDS_PAGE_SIZE && (
                      <PaginationBar
                        page={bedPage}
                        pageSize={PICKER_BEDS_PAGE_SIZE}
                        total={pickerBedsQ.data?.total ?? 0}
                        onPageChange={setBedPage}
                      />
                    )}
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          )}

          {studentId && openAllocationQ.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : openAlloc ? (
            <div className="space-y-3 rounded-2xl border border-warning/30 bg-warning/5 p-4">
              <p className="text-sm font-medium text-foreground">
                This student already has an active allocation
              </p>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <Info
                  label="Current bed"
                  value={
                    openAllocBed
                      ? formatBedLabel(openAllocBed.rooms?.room_number, openAllocBed.code)
                      : "—"
                  }
                />
                <Info label="Room" value={openAllocBed?.rooms?.room_number ?? "—"} />
                <Info label="Status" value={openAlloc.status} />
                <Info label="Since" value={openAlloc.start_date ?? "—"} />
                <Info
                  label="Rent"
                  value={`₹ ${(openAlloc.rent_snapshot_paise / 100).toFixed(2)}`}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedBed
                  ? `To move them to bed ${selectedBedLabel}, use Swap`
                  : "Pick a vacant bed to move them to, then use Swap"}{" "}
                — this keeps their existing agreement, invoices, and payment history intact.
              </p>
            </div>
          ) : (
            <>
              {showReallocation ? (
                <div className="flex items-start gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4">
                  <History className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">Returning resident.</span> This
                    starts a new stay with a fresh agreement, deposit and invoices. Their earlier
                    stays and payments stay on their profile.
                  </p>
                </div>
              ) : null}
              <div>
                <Label htmlFor="fee-plan">Fee plan</Label>
                <Select value={feePlanId} onValueChange={setFeePlanId}>
                  <SelectTrigger id="fee-plan">
                    <SelectValue placeholder="Select a fee plan" />
                  </SelectTrigger>
                  <SelectContent>
                    {(feePlansQ.data ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {feePlansQ.data && feePlansQ.data.length === 0 && (
                  <p className="mt-1 text-xs text-destructive">
                    No active fee plan for this property — create one first, or this allocation
                    won't be billable.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="sd">Start date</Label>
                  <Input
                    id="sd"
                    type="date"
                    value={startDate}
                    // The native picker icon follows the browser colour scheme, which the app
                    // never sets — so it rendered dark-on-dark in the dark theme. Same picker,
                    // just a scheme that matches the theme.
                    className="[color-scheme:light] dark:[color-scheme:dark] [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                    onChange={(e) => setStartDateInput(e.target.value || null)}
                  />
                </div>
                <div>
                  <Label htmlFor="rent">Rent (₹)</Label>
                  <Input
                    id="rent"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    required
                    placeholder={
                      !selectedBed
                        ? "Pick a bed first"
                        : seedsReady
                          ? "Enter monthly rent"
                          : "Loading…"
                    }
                    disabled={!seedsReady}
                    value={rentInput}
                    aria-invalid={rentInput !== "" && rentPaise === null}
                    onChange={(e) => {
                      rentEditedRef.current = true;
                      setRentInput(stripLeadingZeros(e.target.value));
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="dep">Deposit (₹)</Label>
                  <Input
                    id="dep"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    required
                    placeholder={seedsReady ? "Enter security deposit" : "Loading…"}
                    disabled={!seedsReady}
                    value={depositInput}
                    aria-invalid={depositInput !== "" && depositPaise === null}
                    onChange={(e) => {
                      depositEditedRef.current = true;
                      setDepositInput(stripLeadingZeros(e.target.value));
                    }}
                  />
                </div>
                {statusTrigger && <div className="flex items-end">{statusTrigger}</div>}
              </div>
            </>
          )}
          {statusTrigger && openAlloc && <div>{statusTrigger}</div>}
          {canManageBedStatus && fixedBed && statusPanelOpen && (
            <BedStatusInline
              key={fixedBed.id}
              bed={fixedBed}
              onClose={() => setStatusPanelOpen(false)}
              onDone={() => {
                onChanged();
                close();
              }}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {openAlloc ? (
            canEdit ? (
              <Button
                disabled={!selectedBed || swap.isPending || statusPanelOpen}
                onClick={() => swap.mutate()}
              >
                <ArrowRightLeft className="h-4 w-4" /> Swap
              </Button>
            ) : (
              <p className="text-sm text-destructive">
                Access denied — you don't have permission to swap allocations.
              </p>
            )
          ) : canCreate ? (
            <Button
              disabled={
                !selectedBed ||
                !studentId ||
                !feePlanId ||
                !seedsReady ||
                rentPaise === null ||
                depositPaise === null ||
                create.isPending ||
                statusPanelOpen
              }
              onClick={() => create.mutate()}
            >
              <BedSingle className="h-4 w-4" /> {showReallocation ? "Re-allocate" : "Allocate"}
            </Button>
          ) : (
            <p className="text-sm text-destructive">
              Access denied — you don't have permission to allocate beds.
            </p>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium tabular-nums">{value}</p>
    </div>
  );
}
