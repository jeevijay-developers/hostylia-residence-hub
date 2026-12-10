import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  Phone,
  Search,
  Users,
} from "lucide-react";

import {
  StudentAvatar,
  StudentStatusDot,
  StudentStatusPill,
} from "@/components/hostel/students/StudentStatusPill";
import {
  StudentRowActions,
  StudentRowDialog,
  type StudentRowDialogState,
} from "@/components/hostel/students/StudentRowActions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  DIRECTORY_PAGE_SIZE,
  STUDENT_FILTERS,
  useStudentsDirectory,
  type DuesState,
  type StudentCounts,
  type StudentDataSource,
  type StudentFilter,
} from "@/lib/property-students";
import { formatRupees } from "@/lib/student-placement";
import {
  studentDetailLink,
  type StudentsArea,
  type StudentsPermissions,
} from "@/lib/students-access";
import { cn } from "@/lib/utils";

/**
 * The student's name block: a link to their profile in this area, or plain text where the
 * caller can't open profiles (an Accountant without a student key), so it never leads to a
 * page that refuses them. `group` (for the name's hover colour) and the focus ring only apply
 * to the link.
 */
function StudentProfileLink({
  area,
  id,
  canOpen,
  className,
  children,
}: {
  area: StudentsArea;
  id: string;
  canOpen: boolean;
  className: string;
  children: ReactNode;
}) {
  if (!canOpen) return <div className={className}>{children}</div>;
  return (
    <Link
      {...studentDetailLink(area, id)}
      className={cn(
        "group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {children}
    </Link>
  );
}

const FILTER_META: Record<StudentFilter, { label: string; count: (c: StudentCounts) => number }> = {
  ALL: { label: "All", count: (c) => c.total },
  APPLICANT: { label: "Applicant", count: (c) => c.applicant },
  VERIFIED: { label: "Verified", count: (c) => c.verified },
  ACTIVE: { label: "Active", count: (c) => c.active },
  NOTICE_GIVEN: { label: "Notice given", count: (c) => c.noticeGiven },
  MOVED_OUT: { label: "Moved out", count: (c) => c.movedOut },
  REJECTED: { label: "Rejected", count: (c) => c.rejected },
  ARCHIVED: { label: "Archived", count: (c) => c.archived },
};

/** Allocation states that hold a bed before the stay is live. */
const PENDING_STAY: Record<string, string> = {
  PENDING_AGREEMENT: "Agreement pending",
  PENDING_PAYMENT: "First payment pending",
};

/** "+91 98290 11234" for Indian mobile numbers; anything else as stored. */
function formatPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  return local.length === 10 ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : phone;
}

/** Up to five page numbers centred on the current page. */
function pageWindow(page: number, pages: number): number[] {
  const size = Math.min(5, pages);
  const start = Math.max(0, Math.min(page - 2, pages - size));
  return Array.from({ length: size }, (_, i) => start + i);
}

function DuesCell({ dues }: { dues: DuesState }) {
  if (dues.kind === "DUE") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-destructive">
        <CircleAlert className="h-4 w-4" aria-hidden="true" /> Due {formatRupees(dues.paise)}
      </span>
    );
  }
  if (dues.kind === "PAID") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground">
        <CircleCheck className="h-4 w-4 text-success" aria-hidden="true" /> {formatRupees(0)}
        <span className="sr-only">due — all invoices paid</span>
      </span>
    );
  }
  if (dues.kind === "SETTLED") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
        <CircleCheck className="h-4 w-4" aria-hidden="true" /> Settled
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground"
      title="No invoice issued yet"
    >
      <Clock className="h-4 w-4" aria-hidden="true" /> Not billed
    </span>
  );
}

const Dash = () => <span className="text-muted-foreground">—</span>;

/** `tel:` target for a stored phone (digits and a leading +). */
function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/**
 * The property's students: search (name, admission ID, email, phone), status
 * chips with counts, 8 rows per page from the database, and each row's
 * guardian, room/bed, dues and lifecycle actions. The Dues column is left out
 * when the caller can't see invoices (it would otherwise read "Not billed").
 *
 * `source="finance"` (a finance-only Accountant, S3 / B25): rows come from the finance directory,
 * which has no contact details or guardians, so the Phone and Guardian columns, the email line and the
 * call button are left out and search covers name and admission ID only.
 */
export function StudentsDirectoryCard({
  tenantId,
  propertyId,
  area,
  permissions,
  counts,
  initialFilter = "ALL",
  source = "table",
}: {
  tenantId: string;
  propertyId: string;
  area: StudentsArea;
  permissions: StudentsPermissions;
  counts?: StudentCounts;
  /** Where rows come from (see StudentDataSource). */
  source?: StudentDataSource;
  /** Chip selected on first render (deep links such as ?status=NOTICE_GIVEN). */
  initialFilter?: StudentFilter;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StudentFilter>(initialFilter);
  // Row dialogs live here, with a snapshot of the row, so a refetch that moves the row off the
  // page or out of the filter (e.g. after recording its first payment) can't close one mid-edit.
  const [openDialog, setOpenDialog] = useState<StudentRowDialogState | null>(null);
  const q = useDebouncedValue(search.trim(), 300);
  // A new search or filter starts again from page 1.
  const pageKey = `${q}|${filter}`;
  const [paging, setPaging] = useState({ key: pageKey, page: 0 });
  const page = paging.key === pageKey ? paging.page : 0;
  const setPage = (n: number) => setPaging({ key: pageKey, page: n });

  const dirQ = useStudentsDirectory(propertyId, { q, filter, page }, source);
  const showContact = source === "table";
  const rows = dirQ.data?.rows ?? [];
  const total = dirQ.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE));

  // Archiving or moving the last student on a page leaves it empty: step back.
  const isStale = !dirQ.data || dirQ.isPlaceholderData;
  useEffect(() => {
    if (!isStale && page > 0 && page >= pages) {
      setPaging({ key: pageKey, page: pages - 1 });
    }
  }, [isStale, page, pages, pageKey]);

  const isFiltered = q !== "" || filter !== "ALL";
  const showDues = permissions.canViewDues;

  return (
    <Card className="flex h-full min-w-0 flex-col rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="space-y-3 pb-3 max-sm:px-4 max-sm:pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
            <Users className="h-5 w-5 text-primary" aria-hidden="true" />
            Students directory
          </CardTitle>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  showContact ? "Search name, ID, email or phone…" : "Search name or admission ID…"
                }
                aria-label={
                  showContact
                    ? "Search students by name, admission ID, email or phone"
                    : "Search students by name or admission ID"
                }
                className="h-10 rounded-xl pl-9 text-sm lg:h-9"
              />
            </div>
            {/* Below lg the status chips collapse into one compact picker beside the search. */}
            <Select
              value={filter}
              onValueChange={(v) => {
                const next = STUDENT_FILTERS.find((f) => f === v);
                if (next) setFilter(next);
              }}
            >
              <SelectTrigger
                className="h-10 w-auto max-w-[11rem] shrink-0 gap-2 rounded-xl text-sm lg:hidden"
                aria-label="Filter students by status"
              >
                {/* Only the dot + label here: the counts live in the list, so the active
                    filter stays readable at 360px instead of clipping mid-word. */}
                <SelectValue>
                  <span className="inline-flex min-w-0 items-center gap-2">
                    {filter !== "ALL" ? <StudentStatusDot status={filter} /> : null}
                    <span className="truncate">{FILTER_META[filter].label}</span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                {STUDENT_FILTERS.map((f) => {
                  const meta = FILTER_META[f];
                  return (
                    <SelectItem key={f} value={f}>
                      <span className="inline-flex items-center gap-2">
                        {f !== "ALL" ? <StudentStatusDot status={f} /> : null}
                        {meta.label}
                        {counts ? (
                          <span className="tabular-nums text-muted-foreground">
                            ({meta.count(counts).toLocaleString("en-IN")})
                          </span>
                        ) : null}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>
        {/* Radix supplies the roving tabindex and Arrow / Home / End keys. */}
        <ToggleGroup
          type="single"
          value={filter}
          onValueChange={(v) => {
            // A single group sends "" when the active chip is pressed again: keep the filter.
            const next = STUDENT_FILTERS.find((f) => f === v);
            if (next) setFilter(next);
          }}
          aria-label="Filter students by status"
          className="hidden justify-start gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] lg:flex"
        >
          {STUDENT_FILTERS.map((f) => {
            const meta = FILTER_META[f];
            return (
              <ToggleGroupItem
                key={f}
                value={f}
                className="h-8 min-w-0 shrink-0 gap-1.5 whitespace-nowrap rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
              >
                {f !== "ALL" ? <StudentStatusDot status={f} /> : null}
                {meta.label}
                {counts ? (
                  <span className="tabular-nums">
                    ({meta.count(counts).toLocaleString("en-IN")})
                  </span>
                ) : null}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col max-sm:px-4 max-sm:pb-4">
        {dirQ.isLoading ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading students">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : dirQ.isError ? (
          <div className="py-10 text-center" role="alert">
            <p className="text-sm text-muted-foreground">
              Couldn’t load students right now. Please try again.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3 h-10 lg:h-8"
              onClick={() => dirQ.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Users className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              {isFiltered ? "No students match" : "No students yet"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {isFiltered
                ? "Try another name, ID, phone or status."
                : permissions.canCreate
                  ? "Add a student or share the public admission form to get started."
                  : "Share the public admission form to get started."}
            </p>
          </div>
        ) : (
          <div
            className={cn("transition-opacity", dirQ.isFetching && "opacity-70")}
            aria-busy={dirQ.isFetching}
          >
            {/* Phones and tablets: one card per student (the table needs ~900px). */}
            <ul className="divide-y divide-border/60 lg:hidden" aria-label="Students">
              {rows.map((r) => {
                const pending = r.stay ? PENDING_STAY[r.stay.allocationStatus] : undefined;
                return (
                  <li key={r.id} className="flex items-center gap-2 py-3 first:pt-0">
                    <StudentProfileLink
                      area={area}
                      id={r.id}
                      canOpen={permissions.canOpenDetail}
                      className="flex min-w-0 flex-1 items-start gap-3 rounded-xl"
                    >
                      <StudentAvatar id={r.id} name={r.full_name} className="h-10 w-10 text-sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground group-hover:text-primary">
                          {r.full_name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          <span className="sr-only">Admission ID </span>
                          {r.admission_number}
                          {" · "}
                          {r.stay ? (
                            <>
                              Room {r.stay.room} / {r.stay.bed}
                            </>
                          ) : (
                            "No bed"
                          )}
                        </span>
                        {pending ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {pending}
                          </span>
                        ) : null}
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                          <StudentStatusPill status={r.archivedAt ? "ARCHIVED" : r.status} />
                          {showDues ? <DuesCell dues={r.dues} /> : null}
                        </span>
                      </span>
                    </StudentProfileLink>
                    <div className="flex shrink-0 items-center">
                      {showContact && r.phone ? (
                        <Button
                          asChild
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 rounded-full text-primary"
                        >
                          <a href={telHref(r.phone)} aria-label={`Call ${r.full_name}`}>
                            <Phone className="h-4 w-4" aria-hidden="true" />
                          </a>
                        </Button>
                      ) : null}
                      <StudentRowActions
                        row={r}
                        propertyId={propertyId}
                        area={area}
                        permissions={permissions}
                        onOpenDialog={(kind) => setOpenDialog({ kind, row: r })}
                        triggerClassName="h-10 w-10"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="hidden lg:block">
              <Table
                className={
                  showContact
                    ? showDues
                      ? "min-w-[960px]"
                      : "min-w-[860px]"
                    : showDues
                      ? "min-w-[720px]"
                      : "min-w-[620px]"
                }
              >
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Admission ID</TableHead>
                    {showContact ? (
                      <>
                        <TableHead>Phone</TableHead>
                        <TableHead>Guardian</TableHead>
                      </>
                    ) : null}
                    <TableHead>Room / Bed</TableHead>
                    <TableHead>Status</TableHead>
                    {showDues ? <TableHead>Dues</TableHead> : null}
                    <TableHead className="w-12 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {page * DIRECTORY_PAGE_SIZE + i + 1}
                      </TableCell>
                      <TableCell>
                        <StudentProfileLink
                          area={area}
                          id={r.id}
                          canOpen={permissions.canOpenDetail}
                          className="flex items-center gap-2.5 rounded-lg"
                        >
                          <StudentAvatar id={r.id} name={r.full_name} />
                          <span className="min-w-0">
                            <span className="block max-w-[200px] truncate font-medium text-foreground group-hover:text-primary">
                              {r.full_name}
                            </span>
                            {showContact ? (
                              <span className="block max-w-[200px] truncate text-xs text-muted-foreground">
                                {r.email ?? "No email"}
                              </span>
                            ) : null}
                          </span>
                        </StudentProfileLink>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {r.admission_number}
                      </TableCell>
                      {showContact ? (
                        <>
                          <TableCell className="whitespace-nowrap">
                            {r.phone ? (
                              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                                <Phone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                {formatPhone(r.phone)}
                              </span>
                            ) : (
                              <Dash />
                            )}
                          </TableCell>
                          <TableCell>
                            {r.guardian ? (
                              <span className="block max-w-[170px]">
                                <span className="block truncate text-foreground">
                                  {r.guardian.name}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {r.guardian.relationship ?? "Guardian"}
                                </span>
                              </span>
                            ) : (
                              <Dash />
                            )}
                          </TableCell>
                        </>
                      ) : null}
                      <TableCell className="whitespace-nowrap">
                        {r.stay ? (
                          <>
                            <span className="block text-foreground">
                              {r.stay.room} / {r.stay.bed}
                            </span>
                            {PENDING_STAY[r.stay.allocationStatus] ? (
                              <span className="block text-xs text-muted-foreground">
                                {PENDING_STAY[r.stay.allocationStatus]}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <Dash />
                        )}
                      </TableCell>
                      <TableCell>
                        <StudentStatusPill status={r.archivedAt ? "ARCHIVED" : r.status} />
                      </TableCell>
                      {showDues ? (
                        <TableCell className="text-sm">
                          <DuesCell dues={r.dues} />
                        </TableCell>
                      ) : null}
                      <TableCell className="text-right">
                        <StudentRowActions
                          row={r}
                          propertyId={propertyId}
                          area={area}
                          permissions={permissions}
                          onOpenDialog={(kind) => setOpenDialog({ kind, row: r })}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {total > 0 && !dirQ.isError ? (
          <nav
            aria-label="Students pages"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3 text-sm text-muted-foreground"
          >
            <span className="tabular-nums">
              {(page * DIRECTORY_PAGE_SIZE + 1).toLocaleString("en-IN")}–
              {Math.min(total, (page + 1) * DIRECTORY_PAGE_SIZE).toLocaleString("en-IN")} of{" "}
              {total.toLocaleString("en-IN")} {total === 1 ? "student" : "students"}
            </span>
            {pages > 1 ? (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 rounded-lg lg:h-8 lg:w-8"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                {pageWindow(page, pages).map((p) => (
                  <Button
                    key={p}
                    variant={p === page ? "default" : "ghost"}
                    size="icon"
                    className={cn(
                      "h-10 w-10 rounded-lg tabular-nums lg:h-8 lg:w-8",
                      // Phones keep just the current page between the arrows.
                      p !== page && "max-sm:hidden",
                    )}
                    onClick={() => setPage(p)}
                    aria-label={`Page ${p + 1}`}
                    aria-current={p === page ? "page" : undefined}
                  >
                    {p + 1}
                  </Button>
                ))}
                <Button
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 rounded-lg lg:h-8 lg:w-8"
                  disabled={page + 1 >= pages}
                  onClick={() => setPage(page + 1)}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </nav>
        ) : null}

        {openDialog ? (
          <StudentRowDialog
            key={`${openDialog.kind}:${openDialog.row.id}`}
            dialog={openDialog}
            tenantId={tenantId}
            propertyId={propertyId}
            permissions={permissions}
            onClose={() => setOpenDialog(null)}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
