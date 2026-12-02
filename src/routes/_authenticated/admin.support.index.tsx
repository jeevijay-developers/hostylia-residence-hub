import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  Hourglass,
  LifeBuoy,
  Loader,
  Loader2,
  Plus,
  Search,
  Ticket,
} from "lucide-react";

import { ModuleCardTitle, ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import {
  SupportCategoryPill,
  SupportCategoryTile,
  SupportPriorityPill,
  SupportStatusPill,
} from "@/components/support/SupportBadges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { Textarea } from "@/components/ui/textarea";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { formatIstDateTime } from "@/lib/ist";
import { createSupportTicket } from "@/lib/support-ticket.functions";
import {
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  supportPriorityMeta,
  supportStatusLabel,
  ticketReference,
} from "@/lib/support-display";
import {
  DEFAULT_SUPPORT_SORT,
  SUPPORT_PAGE,
  useSupportTicketCounts,
  useSupportTickets,
  type SupportSort,
  type SupportSortKey,
} from "@/lib/support-tickets";
import { useResolvedRole } from "@/lib/user-role";
import { cn, getErrorMessage } from "@/lib/utils";
import {
  SUPPORT_TICKET_CATEGORY_LABELS,
  createSupportTicketSchema,
  supportTicketCategorySchema,
  supportTicketPrioritySchema,
  type SupportTicketCategory,
  type SupportTicketPriority,
} from "@/schemas/support-ticket";

export const Route = createFileRoute("/_authenticated/admin/support/")({
  head: () => ({ meta: [{ title: "Support — Hostylia" }] }),
  component: AdminSupportPage,
});

/**
 * /admin/support — the Hostel Admin's tickets to the Hostylia support team: status KPIs, a
 * searchable / filterable / sortable table paged in the database, and the New ticket form. The
 * table shows every field the form asks for (subject, description, category, priority) plus the
 * reference, status and dates. Tickets are not edited after creation — the conversation continues
 * on the ticket's page.
 */
function AdminSupportPage() {
  const { data: role } = useResolvedRole();
  const tenantId = role?.tenantId ?? null;
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);

  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const [status, setStatus] = useState("ALL");
  const [priority, setPriority] = useState("ALL");
  const [sort, setSort] = useState<SupportSort>(DEFAULT_SUPPORT_SORT);
  const filters = { q, status, priority };
  const pageKey = JSON.stringify([filters, sort]);
  const [paging, setPaging] = useState({ key: pageKey, page: 0 });
  const page = paging.key === pageKey ? paging.page : 0;

  const listQ = useSupportTickets(tenantId, filters, sort, page);
  const countsQ = useSupportTicketCounts(tenantId);
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;
  const counts = countsQ.data;
  const hasFilter = !!q || status !== "ALL" || priority !== "ALL";

  const kpi = {
    isLoading: countsQ.isLoading || !tenantId,
    isError: countsQ.isError,
    onRetry: () => countsQ.refetch(),
  };
  const n = (v: number | undefined) => (v ?? 0).toLocaleString("en-IN");
  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir,
    onSort: (key: SupportSortKey, dir: SortDir) => setSort({ key, dir }),
  };
  const open = (id: string) => navigate({ to: "/admin/support/$id", params: { id } });

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={LifeBuoy}
        title="Support"
        description="Ask the Hostylia team for help and follow your tickets"
        actions={
          <Button
            className="h-10 gap-2 rounded-xl px-4 font-semibold"
            disabled={!tenantId}
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> New ticket
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <FinanceKpiTile
          {...kpi}
          icon={CircleDot}
          label="Open"
          value={n(counts?.open)}
          caption="Not picked up yet"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Loader}
          label="In progress"
          value={n(counts?.inProgress)}
          caption="Being worked on by support"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Hourglass}
          label="Waiting for you"
          value={n(counts?.waitingForYou)}
          caption="Support needs your reply"
        />
        <FinanceKpiTile
          {...kpi}
          icon={CircleCheck}
          label="Resolved"
          value={n(counts?.resolved)}
          caption="Fixed — close them once confirmed"
        />
      </div>

      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 lg:flex-row lg:items-center lg:justify-between">
          <ModuleCardTitle
            icon={Ticket}
            title="Your tickets"
            count={listQ.data ? total : null}
            description="Click a ticket to see the conversation and reply"
          />
          <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto">
            <div className="relative sm:min-w-0 sm:flex-1 lg:w-64 lg:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subject…"
                aria-label="Search tickets by subject"
                className="h-10 rounded-xl pl-9"
              />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-10 rounded-xl sm:w-44" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {SUPPORT_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {supportStatusLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger className="h-10 rounded-xl sm:w-40" aria-label="Filter by priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All priorities</SelectItem>
                {SUPPORT_PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {supportPriorityMeta(p).label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {!tenantId || listQ.isLoading ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading tickets">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : listQ.isError ? (
            <div className="py-10 text-center" role="alert">
              <p className="text-sm text-muted-foreground">
                We couldn't load your support tickets. Please try again.
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => listQ.refetch()}>
                Try again
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <LifeBuoy className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">
                {hasFilter ? "No tickets match" : "No support tickets yet"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasFilter
                  ? "Try another search, status or priority."
                  : "Stuck with something? Raise a ticket and the Hostylia team will get back to you."}
              </p>
              {!hasFilter ? (
                <Button className="mt-4 rounded-xl" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> New ticket
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div className={cn("overflow-x-auto", listQ.isFetching && "opacity-70")}>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Ticket</TableHead>
                      <TableHead>Category</TableHead>
                      <SortableHead label="Priority" sortKey="priority" {...sortProps} />
                      <TableHead>Status</TableHead>
                      <SortableHead label="Raised" sortKey="created" {...sortProps} />
                      <SortableHead label="Last update" sortKey="updated" {...sortProps} />
                      <TableHead className="w-10">
                        <span className="sr-only">Open</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((t) => (
                      <TableRow key={t.id} className="cursor-pointer" onClick={() => open(t.id)}>
                        <TableCell className="max-w-[340px]">
                          <span className="flex min-w-0 items-center gap-3">
                            <SupportCategoryTile category={t.category} />
                            <span className="min-w-0">
                              <span
                                className="block truncate font-medium text-foreground"
                                title={t.subject}
                              >
                                {t.subject}
                              </span>
                              <span
                                className="block truncate text-xs text-muted-foreground"
                                title={t.description}
                              >
                                <span className="font-mono">{ticketReference(t.id)}</span>
                                {t.description ? ` · ${t.description}` : ""}
                              </span>
                            </span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <SupportCategoryPill category={t.category} />
                        </TableCell>
                        <TableCell>
                          <SupportPriorityPill priority={t.priority} />
                        </TableCell>
                        <TableCell>
                          <SupportStatusPill status={t.status} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatIstDateTime(t.created_at)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatIstDateTime(t.updated_at)}
                        </TableCell>
                        <TableCell>
                          <ChevronRight
                            className="h-4 w-4 text-muted-foreground"
                            aria-hidden="true"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {total > SUPPORT_PAGE ? (
                <div className="border-t border-border/60 pt-2">
                  <PaginationBar
                    page={page}
                    pageSize={SUPPORT_PAGE}
                    total={total}
                    onPageChange={(p) => setPaging({ key: pageKey, page: p })}
                  />
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {tenantId ? (
        <CreateTicketDialog
          tenantId={tenantId}
          open={createOpen}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
    </div>
  );
}

type FieldErrors = Partial<Record<"subject" | "category" | "description", string>>;

function CreateTicketDialog({
  tenantId,
  open,
  onClose,
}: {
  tenantId: string;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const createFn = useServerFn(createSupportTicket);

  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<SupportTicketCategory | "">("");
  const [priority, setPriority] = useState<SupportTicketPriority>("MEDIUM");
  const [description, setDescription] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);

  // Every open starts from a blank form.
  useEffect(() => {
    if (!open) return;
    setSubject("");
    setCategory("");
    setPriority("MEDIUM");
    setDescription("");
    setIsSubmitted(false);
  }, [open]);

  const parsed = createSupportTicketSchema.safeParse({
    tenant_id: tenantId,
    subject,
    category: category || undefined,
    priority,
    description,
  });
  const errors: FieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key === "subject") errors.subject ??= issue.message;
      if (key === "category") errors.category ??= "Choose a category";
      if (key === "description") errors.description ??= issue.message;
    }
  }
  const shown: FieldErrors = isSubmitted ? errors : {};

  const create = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error("Check the highlighted fields");
      return createFn({ data: parsed.data });
    },
    onSuccess: () => {
      toast.success("Support ticket created — the Hostylia team will reply here");
      qc.invalidateQueries({ queryKey: ["my-support-tickets", tenantId] });
      onClose();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not create the ticket")),
  });

  const isBusy = create.isPending;

  return (
    <Dialog open={open} onOpenChange={(o) => (!o && isBusy ? undefined : !o && onClose())}>
      <DialogContent className="flex max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:max-w-lg sm:rounded-2xl">
        <DialogHeader className="border-b border-border px-6 pb-4 pt-6">
          <DialogTitle className="flex items-center gap-2">
            <LifeBuoy aria-hidden="true" className="h-5 w-5 text-primary" />
            New support ticket
          </DialogTitle>
          <DialogDescription>
            Tell the Hostylia team what's wrong. You can add screenshots in the conversation.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            setIsSubmitted(true);
            if (parsed.success) create.mutate();
          }}
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label htmlFor="ticket-subject">
                Subject <span className="text-destructive">*</span>
              </Label>
              <Input
                id="ticket-subject"
                value={subject}
                maxLength={200}
                disabled={isBusy}
                aria-invalid={!!shown.subject}
                placeholder="e.g. Receipts are not being generated"
                onChange={(e) => setSubject(e.target.value)}
              />
              {shown.subject ? (
                <p className="text-xs font-medium text-destructive">{shown.subject}</p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ticket-category">
                  Category <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={category}
                  disabled={isBusy}
                  onValueChange={(v) => {
                    const c = supportTicketCategorySchema.safeParse(v);
                    if (c.success) setCategory(c.data);
                  }}
                >
                  <SelectTrigger id="ticket-category" aria-invalid={!!shown.category}>
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {supportTicketCategorySchema.options.map((c) => (
                      <SelectItem key={c} value={c}>
                        {SUPPORT_TICKET_CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {shown.category ? (
                  <p className="text-xs font-medium text-destructive">{shown.category}</p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ticket-priority">Priority</Label>
                <Select
                  value={priority}
                  disabled={isBusy}
                  onValueChange={(v) => {
                    const p = supportTicketPrioritySchema.safeParse(v);
                    if (p.success) setPriority(p.data);
                  }}
                >
                  <SelectTrigger id="ticket-priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORT_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {supportPriorityMeta(p).label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ticket-description">
                Description <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="ticket-description"
                rows={6}
                maxLength={5000}
                disabled={isBusy}
                aria-invalid={!!shown.description}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What's happening, what did you expect, steps to reproduce…"
              />
              {shown.description ? (
                <p className="text-xs font-medium text-destructive">{shown.description}</p>
              ) : null}
            </div>
          </div>
          <DialogFooter className="gap-2 border-t border-border bg-card px-6 py-4">
            <Button type="button" variant="ghost" disabled={isBusy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isBusy}>
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <LifeBuoy className="h-4 w-4" aria-hidden="true" />
              )}
              {isBusy ? "Creating…" : "Create ticket"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
