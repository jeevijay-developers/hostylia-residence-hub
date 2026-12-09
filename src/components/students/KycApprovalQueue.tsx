import { useEffect, useId, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CircleCheck,
  CircleX,
  Clock,
  Inbox,
  Loader2,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { KycDocumentViewButton } from "@/components/students/KycDocumentViewButton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useDecideKycDocument } from "@/lib/kyc-review";
import { avatarTone, initials } from "@/lib/property-finance";
import { cn } from "@/lib/utils";
import { kycDocumentLabel, kycDocumentTypeEnum } from "@/schemas/student";

interface KycStudent {
  id: string;
  full_name: string;
  admission_number: string;
}

interface PendingKycDoc {
  id: string;
  document_type: string;
  original_filename: string;
  owner_id: string;
  created_at: string;
  student: KycStudent | null;
}

interface DecidedKycDoc {
  id: string;
  document_type: string;
  original_filename: string;
  owner_id: string;
  verification_status: string;
  verified_at: string | null;
  rejection_reason: string | null;
  reviewer_role: string | null;
  reviewer_name: string | null;
  student: KycStudent | null;
}

const REVIEWER_ROLE_LABEL: Record<string, string> = {
  HOSTEL_ADMIN: "Admin",
  WARDEN: "Warden",
};

/** Latest decisions shown on the card; the rest are in "View all". */
const REVIEWED_PREVIEW_COUNT = 5;
const REVIEWED_PAGE_SIZE = 10;

const DECIDED_COLUMNS =
  "id, document_type, original_filename, owner_id, verification_status, verified_at, rejection_reason, verified_by";

type DecidedRow = {
  id: string;
  document_type: string;
  original_filename: string;
  owner_id: string;
  verification_status: string;
  verified_at: string | null;
  rejection_reason: string | null;
  verified_by: string | null;
};

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const formatDate = (iso: string) => dateFmt.format(new Date(iso));

/** "Today", "1 day", "6 days" since the upload. */
function waitingFor(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}

/** Pending documents per page of the card (oldest upload first). */
const PENDING_PAGE_SIZE = 25;

/**
 * One page of the pending KYC documents the caller can see (RLS-scoped, as before), with the exact
 * total for the Pending badge. Paged in the database: the old single read stopped at PostgREST's
 * 1000-row limit (the badge capped there and later documents never showed) and sent every owner id of
 * every pending document in one URL. Keyed under "kyc-pending-queue" so every approve / reject surface
 * that invalidates that prefix refreshes it.
 *
 * `propertyId` (a string) limits the queue to that property, as the Hostel Admin dashboard does for its
 * selected property; this uses the partial index idx_documents_property_kyc_pending. `null` keeps the
 * RLS-only scope (the Warden brief, whose RLS already limits it to the warden's own properties).
 */
function usePendingKycQueue(propertyId: string | null, page: number) {
  return useQuery({
    queryKey: ["kyc-pending-queue", "card", propertyId, page],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<{ rows: PendingKycDoc[]; total: number }> => {
      const from = page * PENDING_PAGE_SIZE;
      let q = supabase
        .from("documents")
        .select("id, document_type, original_filename, owner_id, created_at", { count: "exact" })
        .eq("owner_type", "STUDENT")
        .eq("verification_status", "PENDING")
        .is("deleted_at", null);
      if (propertyId) q = q.eq("property_id", propertyId);
      const {
        data: docs,
        error,
        count,
      } = await q
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PENDING_PAGE_SIZE - 1);
      if (error) throw error;
      const total = count ?? (docs ?? []).length;
      const ownerIds = [...new Set((docs ?? []).map((d) => d.owner_id))];
      if (ownerIds.length === 0) return { rows: [], total };
      const { data: students, error: studentsErr } = await supabase
        .from("students")
        .select("id, full_name, admission_number")
        .in("id", ownerIds);
      if (studentsErr) throw studentsErr;
      const byId = new Map((students ?? []).map((s) => [s.id, s]));
      return {
        rows: (docs ?? []).map((d) => ({ ...d, student: byId.get(d.owner_id) ?? null })),
        total,
      };
    },
  });
}

/** The latest decisions (VERIFIED or REJECTED), with who decided and when.
 * Reviewer name + role were captured at decision time by
 * fn_decide_kyc_document, not reconstructed from role_assignments. */
function useDecidedKycQueue() {
  return useQuery({
    queryKey: ["kyc-decided-queue"],
    queryFn: async (): Promise<DecidedKycDoc[]> => {
      const { data: docs, error } = await supabase
        .from("documents")
        .select(DECIDED_COLUMNS)
        .eq("owner_type", "STUDENT")
        .in("verification_status", ["VERIFIED", "REJECTED"])
        .is("deleted_at", null)
        .order("verified_at", { ascending: false })
        .limit(REVIEWED_PREVIEW_COUNT);
      if (error) throw error;
      return attachDecidedDetails(docs ?? []);
    },
  });
}

function useDecidedKycCount() {
  return useQuery({
    queryKey: ["kyc-decided-count"],
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from("documents")
        .select("id", { count: "exact", head: true })
        .eq("owner_type", "STUDENT")
        .in("verification_status", ["VERIFIED", "REJECTED"])
        .is("deleted_at", null);
      if (error) throw error;
      return count ?? 0;
    },
  });
}

async function attachDecidedDetails(rows: DecidedRow[]): Promise<DecidedKycDoc[]> {
  if (rows.length === 0) return [];

  const ownerIds = [...new Set(rows.map((d) => d.owner_id))];
  const reviewerIds = [...new Set(rows.map((d) => d.verified_by).filter((v): v is string => !!v))];

  const [{ data: students }, { data: reviews }, { data: reviewers }] = await Promise.all([
    supabase.from("students").select("id, full_name, admission_number").in("id", ownerIds),
    supabase
      .from("document_reviews")
      .select("document_id, reviewer_role")
      .in(
        "document_id",
        rows.map((d) => d.id),
      ),
    reviewerIds.length
      ? supabase.from("profiles").select("id, full_name").in("id", reviewerIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);

  const studentById = new Map((students ?? []).map((s) => [s.id, s]));
  const roleByDocId = new Map((reviews ?? []).map((r) => [r.document_id, r.reviewer_role]));
  const reviewerById = new Map((reviewers ?? []).map((r) => [r.id, r.full_name]));

  return rows.map((d) => ({
    ...d,
    student: studentById.get(d.owner_id) ?? null,
    reviewer_role: roleByDocId.get(d.id) ?? null,
    reviewer_name: d.verified_by ? (reviewerById.get(d.verified_by) ?? null) : null,
  }));
}

/* ------------------------------------------------------------------ */
/* Shared table pieces                                                 */
/* ------------------------------------------------------------------ */

/**
 * The only scrolling region: the rows scroll (both ways on narrow screens)
 * under a sticky header, while the card or dialog around them stays put.
 */
function KycTable({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("overflow-auto rounded-xl border border-border", className)}>
      <table className="w-full min-w-[640px] caption-bottom text-sm">{children}</table>
    </div>
  );
}

function KycTableHeader({ children }: { children: ReactNode }) {
  return (
    <TableHeader className="sticky top-0 z-10 bg-muted [&_th]:h-9 [&_th]:px-3 [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide">
      <TableRow className="hover:bg-transparent">{children}</TableRow>
    </TableHeader>
  );
}

function SkeletonRows({ cols, rows = 3 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r} className="hover:bg-transparent">
          {Array.from({ length: cols }, (_, c) => (
            <TableCell key={c} className="px-3 py-3">
              <Skeleton className={cn("h-4", c === 0 ? "w-36" : "w-20")} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/** Compact empty / error row: one line inside the table, no tall placeholder. */
function MessageRow({
  cols,
  icon: Icon,
  title,
  description,
  tone = "muted",
  action,
}: {
  cols: number;
  icon: typeof Inbox;
  title: string;
  description?: string;
  tone?: "muted" | "error";
  action?: ReactNode;
}) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={cols} className="px-3 py-8">
        <div
          role={tone === "error" ? "alert" : undefined}
          className="flex flex-col items-center gap-2 text-center"
        >
          <span
            className={cn(
              "grid h-10 w-10 place-items-center rounded-full",
              tone === "error"
                ? "bg-destructive/10 text-destructive"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-foreground">{title}</p>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
          {action}
        </div>
      </TableCell>
    </TableRow>
  );
}

function StudentCell({ student, fallbackId }: { student: KycStudent | null; fallbackId: string }) {
  const name = student?.full_name ?? "Unknown student";
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
          avatarTone(student?.id ?? fallbackId),
        )}
        aria-hidden="true"
      >
        {initials(name) || "?"}
      </span>
      <span className="min-w-0">
        <span className="block max-w-[180px] truncate font-medium text-foreground" title={name}>
          {name}
        </span>
        {student?.admission_number ? (
          <span className="block text-xs text-muted-foreground">{student.admission_number}</span>
        ) : null}
      </span>
    </span>
  );
}

function DocumentCell({ type, fileName }: { type: string; fileName: string }) {
  return (
    <span className="block min-w-0">
      <span className="block font-medium text-foreground">{kycDocumentLabel(type)}</span>
      <span className="block max-w-[200px] truncate text-xs text-muted-foreground" title={fileName}>
        {fileName}
      </span>
    </span>
  );
}

/** Colour + icon + text, never colour alone. */
function KycStatusPill({ status }: { status: string }) {
  const verified = status === "VERIFIED";
  const Icon = verified ? CircleCheck : CircleX;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        verified ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {verified ? "Verified" : "Rejected"}
    </span>
  );
}

function CountBadge({ value, highlight }: { value: number | null; highlight?: boolean }) {
  if (value == null) return null;
  return (
    <span
      className={cn(
        "ml-1.5 rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums",
        highlight && value > 0 ? "bg-warning/15 text-warning" : "bg-muted-foreground/10",
      )}
    >
      {value.toLocaleString("en-IN")}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

/** Shared KYC approvals card — used on both the Warden daily brief and the
 * Hostel Admin dashboard (which passes its selected `propertyId`; the Pending
 * tab then lists only that property's documents). Both tabs read the same underlying `documents`
 * rows, so a decision made from either surface is immediately visible on the
 * other. Approve/reject go through fn_decide_kyc_document (row-locked,
 * PENDING-gated, writes document_reviews) via useDecideKycDocument, so two
 * reviewers racing the same document can't both "win". */
export function KycApprovalQueueCard({ propertyId = null }: { propertyId?: string | null } = {}) {
  const [pendingPage, setPendingPage] = useState(0);
  // A different property starts at its first page.
  useEffect(() => {
    setPendingPage(0);
  }, [propertyId]);
  const pendingQ = usePendingKycQueue(propertyId, pendingPage);
  const decidedQ = useDecidedKycQueue();
  const decidedCountQ = useDecidedKycCount();
  const [viewAllOpen, setViewAllOpen] = useState(false);

  const pending = pendingQ.data?.rows ?? [];
  const decided = decidedQ.data ?? [];
  const pendingCount = pendingQ.data ? pendingQ.data.total : null;
  // A decision can empty the last page: step back to the last page that still has documents.
  const pendingLastPage = Math.max(0, Math.ceil((pendingCount ?? 0) / PENDING_PAGE_SIZE) - 1);
  useEffect(() => {
    if (pendingCount !== null && pendingPage > pendingLastPage) setPendingPage(pendingLastPage);
  }, [pendingCount, pendingPage, pendingLastPage]);
  const reviewedCount = decidedCountQ.data ?? null;

  return (
    <Card>
      <Tabs defaultValue="pending">
        <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <ModuleCardTitle
            icon={ShieldCheck}
            title="KYC approvals"
            description="Identity documents uploaded by students"
          />
          <TabsList className="self-start sm:self-auto">
            <TabsTrigger value="pending">
              Pending
              <CountBadge value={pendingCount} highlight />
            </TabsTrigger>
            <TabsTrigger value="reviewed">
              Reviewed
              <CountBadge value={reviewedCount} />
            </TabsTrigger>
          </TabsList>
        </CardHeader>

        <CardContent className="pt-0">
          <TabsContent value="pending" className="mt-0">
            <KycTable className="max-h-[26rem]">
              <KycTableHeader>
                <TableHead>Student</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </KycTableHeader>
              <TableBody>
                {pendingQ.isPending ? (
                  <SkeletonRows cols={4} />
                ) : pendingQ.isError ? (
                  <MessageRow
                    cols={4}
                    icon={AlertTriangle}
                    tone="error"
                    title="Couldn't load pending documents"
                    action={
                      <Button size="sm" variant="outline" onClick={() => pendingQ.refetch()}>
                        Try again
                      </Button>
                    }
                  />
                ) : pending.length === 0 ? (
                  <MessageRow
                    cols={4}
                    icon={CircleCheck}
                    title="All caught up"
                    description="No KYC documents are waiting for review."
                  />
                ) : (
                  pending.map((doc) => <PendingRow key={doc.id} doc={doc} />)
                )}
              </TableBody>
            </KycTable>
            {(pendingCount ?? 0) > PENDING_PAGE_SIZE && (
              <div className="mt-3">
                <PaginationBar
                  page={pendingPage}
                  pageSize={PENDING_PAGE_SIZE}
                  total={pendingCount ?? 0}
                  onPageChange={setPendingPage}
                />
              </div>
            )}
          </TabsContent>

          <TabsContent value="reviewed" className="mt-0">
            <KycTable>
              <DecidedTableHeader />
              <TableBody>
                {decidedQ.isPending ? (
                  <SkeletonRows cols={6} />
                ) : decidedQ.isError ? (
                  <MessageRow
                    cols={6}
                    icon={AlertTriangle}
                    tone="error"
                    title="Couldn't load reviewed documents"
                    action={
                      <Button size="sm" variant="outline" onClick={() => decidedQ.refetch()}>
                        Try again
                      </Button>
                    }
                  />
                ) : decided.length === 0 ? (
                  <MessageRow cols={6} icon={Inbox} title="No documents reviewed yet" />
                ) : (
                  decided.map((doc) => <DecidedRowView key={doc.id} doc={doc} />)
                )}
              </TableBody>
            </KycTable>
            {(reviewedCount ?? 0) > 0 ? (
              <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
                <span className="tabular-nums">
                  Latest {Math.min(decided.length, reviewedCount ?? 0)} of{" "}
                  {(reviewedCount ?? 0).toLocaleString("en-IN")}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="-mr-2 text-primary"
                  onClick={() => setViewAllOpen(true)}
                >
                  View all reviewed <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </TabsContent>
        </CardContent>
      </Tabs>
      <AllReviewedKycDialog open={viewAllOpen} onOpenChange={setViewAllOpen} />
    </Card>
  );
}

function DecidedTableHeader() {
  return (
    <KycTableHeader>
      <TableHead>Student</TableHead>
      <TableHead>Document</TableHead>
      <TableHead>Status</TableHead>
      <TableHead>Reviewed by</TableHead>
      <TableHead>Reviewed on</TableHead>
      <TableHead className="w-px text-right">
        <span className="sr-only">Actions</span>
      </TableHead>
    </KycTableHeader>
  );
}

function DecidedRowView({ doc }: { doc: DecidedKycDoc }) {
  const roleLabel = doc.reviewer_role
    ? (REVIEWER_ROLE_LABEL[doc.reviewer_role] ?? doc.reviewer_role)
    : null;
  return (
    <TableRow>
      <TableCell className="px-3 py-2.5">
        <StudentCell student={doc.student} fallbackId={doc.owner_id} />
      </TableCell>
      <TableCell className="px-3 py-2.5">
        <DocumentCell type={doc.document_type} fileName={doc.original_filename} />
      </TableCell>
      <TableCell className="px-3 py-2.5">
        <KycStatusPill status={doc.verification_status} />
        {doc.verification_status === "REJECTED" && doc.rejection_reason ? (
          <span
            className="mt-1 block max-w-[200px] truncate text-xs text-muted-foreground"
            title={doc.rejection_reason}
          >
            {doc.rejection_reason}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="px-3 py-2.5">
        {doc.reviewer_name || roleLabel ? (
          <span className="block min-w-0">
            <span className="block max-w-[160px] truncate text-foreground">
              {doc.reviewer_name ?? roleLabel}
            </span>
            {doc.reviewer_name && roleLabel ? (
              <span className="block text-xs text-muted-foreground">{roleLabel}</span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap px-3 py-2.5 tabular-nums text-muted-foreground">
        {doc.verified_at ? formatDate(doc.verified_at) : "—"}
      </TableCell>
      <TableCell className="px-3 py-2.5 text-right">
        <KycDocumentViewButton documentId={doc.id} documentType={doc.document_type} />
      </TableCell>
    </TableRow>
  );
}

function PendingRow({ doc }: { doc: PendingKycDoc }) {
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const label = kycDocumentLabel(doc.document_type);
  const name = doc.student?.full_name ?? "Unknown student";

  // Hook-level callbacks run before the queue refresh, so the toast still shows
  // when the refreshed queue drops this row. "This document has already been
  // reviewed" (another reviewer won the race) is shown verbatim.
  const decide = useDecideKycDocument({
    onSuccess: (vars) => {
      toast.success(
        `${label} ${vars.decision === "VERIFIED" ? "approved" : "rejected"} for ${name}`,
      );
      setRejectOpen(false);
      setReason("");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save the decision"),
  });

  const run = (decision: "VERIFIED" | "REJECTED") =>
    decide.mutate({
      documentId: doc.id,
      ownerId: doc.owner_id,
      decision,
      reason: decision === "REJECTED" ? reason : undefined,
    });
  const busy = (decision: "VERIFIED" | "REJECTED") =>
    decide.isPending && decide.variables?.decision === decision;

  return (
    <TableRow>
      <TableCell className="px-3 py-2.5">
        <StudentCell student={doc.student} fallbackId={doc.owner_id} />
      </TableCell>
      <TableCell className="px-3 py-2.5">
        <DocumentCell type={doc.document_type} fileName={doc.original_filename} />
      </TableCell>
      <TableCell className="whitespace-nowrap px-3 py-2.5">
        <span className="block tabular-nums text-foreground">{formatDate(doc.created_at)}</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="h-3 w-3" aria-hidden="true" /> Waiting {waitingFor(doc.created_at)}
        </span>
      </TableCell>
      <TableCell className="px-3 py-2.5">
        <div className="flex items-center justify-end gap-2">
          <KycDocumentViewButton documentId={doc.id} documentType={doc.document_type} />
          <Popover open={rejectOpen} onOpenChange={setRejectOpen}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                disabled={decide.isPending}
                className="text-destructive hover:text-destructive"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Reject
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-2">
              <Label htmlFor={reasonId}>Why are you rejecting this {label}?</Label>
              <Textarea
                id={reasonId}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="e.g. Photo is blurry — please upload a clearer copy"
              />
              <p className="text-xs text-muted-foreground">The student sees this reason.</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setRejectOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={decide.isPending || !reason.trim()}
                  onClick={() => run("REJECTED")}
                >
                  {busy("REJECTED") ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : null}
                  Reject
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <Button size="sm" disabled={decide.isPending} onClick={() => run("VERIFIED")}>
            {busy("VERIFIED") ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-4 w-4" aria-hidden="true" />
            )}
            Approve
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

/* ------------------------------------------------------------------ */
/* "View all reviewed" dialog                                          */
/* ------------------------------------------------------------------ */

const ALL = "ALL";

interface ReviewedFilters {
  search: string;
  status: string;
  docType: string;
  reviewer: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: ReviewedFilters = {
  search: "",
  status: ALL,
  docType: ALL,
  reviewer: ALL,
  from: "",
  to: "",
};

/** Full reviewed list: server-side search/filter/pagination (never loads
 * every reviewed row client-side). Only fetches while the dialog is open.
 * Title, filters and pager stay fixed; only the table scrolls. */
function AllReviewedKycDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [filters, setFilters] = useState<ReviewedFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(0);
  const search = filters.search.trim();
  const isFiltered = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);

  const update = (patch: Partial<ReviewedFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(0);
  };

  const reviewersQ = useQuery({
    queryKey: ["kyc-reviewers"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("documents")
        .select("verified_by")
        .eq("owner_type", "STUDENT")
        .in("verification_status", ["VERIFIED", "REJECTED"])
        .not("verified_by", "is", null)
        .limit(1000);
      if (error) throw error;
      const ids = [
        ...new Set((data ?? []).map((d) => d.verified_by).filter((v): v is string => !!v)),
      ];
      if (ids.length === 0) return [];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", ids);
      return (profiles ?? []).map((p) => ({ id: p.id, name: p.full_name ?? "Unknown" }));
    },
  });

  const listQ = useQuery({
    queryKey: ["kyc-decided-all", filters, page],
    enabled: open,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<{ rows: DecidedKycDoc[]; total: number }> => {
      let ownerIds: string[] | null = null;
      if (search) {
        const { data: matches } = await supabase
          .from("students")
          .select("id")
          .ilike("full_name", `%${search.replace(/[%,]/g, " ")}%`)
          .limit(200);
        ownerIds = (matches ?? []).map((s) => s.id);
        if (ownerIds.length === 0) return { rows: [], total: 0 };
      }
      let q = supabase
        .from("documents")
        .select(DECIDED_COLUMNS, { count: "exact" })
        .eq("owner_type", "STUDENT")
        .is("deleted_at", null);
      q =
        filters.status === ALL
          ? q.in("verification_status", ["VERIFIED", "REJECTED"])
          : q.eq("verification_status", filters.status);
      if (ownerIds) q = q.in("owner_id", ownerIds);
      if (filters.docType !== ALL) q = q.eq("document_type", filters.docType);
      if (filters.reviewer !== ALL) q = q.eq("verified_by", filters.reviewer);
      if (filters.from) {
        q = q.gte("verified_at", new Date(`${filters.from}T00:00:00`).toISOString());
      }
      if (filters.to) {
        const end = new Date(`${filters.to}T00:00:00`);
        end.setDate(end.getDate() + 1);
        q = q.lt("verified_at", end.toISOString());
      }
      const { data, count, error } = await q
        .order("verified_at", { ascending: false })
        .range(page * REVIEWED_PAGE_SIZE, (page + 1) * REVIEWED_PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: await attachDecidedDetails(data ?? []), total: count ?? 0 };
    },
  });

  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <div className="space-y-4 border-b border-border px-6 pb-4 pt-6">
          <DialogHeader className="pr-8">
            <DialogTitle>Reviewed KYC documents</DialogTitle>
            <DialogDescription>
              Every approved and rejected document, newest first.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative sm:col-span-2 lg:col-span-6">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                placeholder="Search student name"
                aria-label="Search student name"
                value={filters.search}
                onChange={(e) => update({ search: e.target.value })}
                className="pl-9"
              />
            </div>
            <Select value={filters.status} onValueChange={(v) => update({ status: v })}>
              <SelectTrigger aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                <SelectItem value="VERIFIED">Verified</SelectItem>
                <SelectItem value="REJECTED">Rejected</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filters.docType} onValueChange={(v) => update({ docType: v })}>
              <SelectTrigger aria-label="Document type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All documents</SelectItem>
                {kycDocumentTypeEnum.options.map((t) => (
                  <SelectItem key={t} value={t}>
                    {kycDocumentLabel(t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filters.reviewer} onValueChange={(v) => update({ reviewer: v })}>
              <SelectTrigger aria-label="Reviewer" className="lg:col-span-2">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All reviewers</SelectItem>
                {(reviewersQ.data ?? []).map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DateField
              label="From"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(from) => update({ from })}
            />
            <DateField
              label="To"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(to) => update({ to })}
            />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-6 py-4">
          <KycTable className={cn("min-h-0 flex-1", listQ.isPlaceholderData && "opacity-60")}>
            <DecidedTableHeader />
            <TableBody>
              {listQ.isPending ? (
                <SkeletonRows cols={6} rows={6} />
              ) : listQ.isError ? (
                <MessageRow
                  cols={6}
                  icon={AlertTriangle}
                  tone="error"
                  title="Couldn't load reviewed documents"
                  action={
                    <Button size="sm" variant="outline" onClick={() => listQ.refetch()}>
                      Try again
                    </Button>
                  }
                />
              ) : rows.length === 0 ? (
                <MessageRow
                  cols={6}
                  icon={Inbox}
                  title={
                    isFiltered ? "No documents match these filters" : "No documents reviewed yet"
                  }
                  action={
                    isFiltered ? (
                      <Button size="sm" variant="outline" onClick={() => update(EMPTY_FILTERS)}>
                        Clear filters
                      </Button>
                    ) : null
                  }
                />
              ) : (
                rows.map((doc) => <DecidedRowView key={doc.id} doc={doc} />)
              )}
            </TableBody>
          </KycTable>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-6 py-2">
          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={() => update(EMPTY_FILTERS)}>
              <X className="h-4 w-4" aria-hidden="true" /> Clear filters
            </Button>
          ) : (
            <span />
          )}
          <PaginationBar
            page={page}
            pageSize={REVIEWED_PAGE_SIZE}
            total={total}
            onPageChange={setPage}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Date input with its label inside the field, so the filter row stays one line high. */
function DateField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <Input
        type="date"
        aria-label={`Reviewed ${label.toLowerCase()}`}
        className="pl-12 dark:[color-scheme:dark]"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
