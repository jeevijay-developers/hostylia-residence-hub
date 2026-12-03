import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Building2, CalendarRange, Layers, Pencil, Plus, Search, Trash2, X } from "lucide-react";

import { FeePlanForm } from "@/components/finance/FeePlanForm";
import { FilterChoiceGroup, FinanceFilterSheet } from "@/components/finance/FinanceFilterSheet";
import { FeePlanStatusPill } from "@/components/finance/FinanceStatusPills";
import { FinanceCardTitle, FinancePageHeader } from "@/components/hostel/finance/FinancePageHeader";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
import { supabase } from "@/integrations/supabase/client";
import { formatInr } from "@/lib/finance";
import { deleteOrDeactivateFeePlan } from "@/lib/finance.functions";
import { billingFrequencyLabel, FEE_PLAN_STATUS_LABEL } from "@/lib/fee-plan-display";
import { fullDate } from "@/lib/property-finance";
import { useMyPermission } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";
import {
  billingFrequencyEnum,
  componentTypeEnum,
  feePlanFormSchema,
  type FeePlanFormInput,
} from "@/schemas/finance";

const STATUS_FILTERS = ["ALL", "ACTIVE", "DRAFT", "INACTIVE", "ARCHIVED"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

// Phone sort choices (filter sheet only); "newest" keeps the query's own order.
const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "name", label: "Name A–Z" },
  { value: "total_desc", label: "Highest total" },
  { value: "total_asc", label: "Lowest total" },
] as const;
type PlanSort = (typeof SORTS)[number]["value"];

interface FeePlanRow {
  id: string;
  property_id: string;
  name: string;
  code: string;
  billing_frequency: string;
  due_day: number;
  grace_period_days: number;
  late_fee_type: string;
  late_fee_value: number;
  effective_from: string;
  effective_until: string | null;
  status: string;
  fee_plan_components:
    | {
        id: string;
        name: string;
        component_type: string;
        amount_paise: number;
        allow_zero_amount: boolean;
        is_refundable: boolean;
        is_taxable: boolean;
        tax_rate_basis_points: number;
        is_active: boolean | null;
        display_order: number | null;
      }[]
    | null;
}

function activeComponents(p: FeePlanRow) {
  return (p.fee_plan_components ?? [])
    .filter((c) => c.is_active !== false)
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
}

function planTotal(p: FeePlanRow) {
  return activeComponents(p).reduce((s, c) => s + c.amount_paise, 0);
}

/** A saved row -> the exact values the Create / Edit form edits. */
function toFormInput(p: FeePlanRow): FeePlanFormInput {
  const shape = feePlanFormSchema.shape;
  return {
    id: p.id,
    property_id: p.property_id,
    name: p.name,
    code: p.code,
    billing_frequency: billingFrequencyEnum.catch("MONTHLY").parse(p.billing_frequency),
    due_day: p.due_day,
    grace_period_days: p.grace_period_days,
    late_fee_type: shape.late_fee_type.catch("NONE").parse(p.late_fee_type),
    late_fee_value: p.late_fee_value,
    effective_from: p.effective_from,
    effective_until: p.effective_until ?? "",
    status: shape.status.catch("DRAFT").parse(p.status),
    components: activeComponents(p).map((c) => ({
      id: c.id,
      name: c.name,
      component_type: componentTypeEnum.catch("OTHER").parse(c.component_type),
      amount_paise: c.amount_paise,
      allow_zero_amount: c.allow_zero_amount,
      is_refundable: c.is_refundable,
      is_taxable: c.is_taxable,
      tax_rate_basis_points: c.tax_rate_basis_points,
    })),
  };
}

/**
 * Fee Templates page — shared by the Admin, Accountant and Warden fee-plan
 * routes. RLS (`fee_plans_staff_*` via can_view/create/edit/delete_fee_plans)
 * is the real boundary; `canCreate` / `canEdit` only hide what the caller may
 * not do (both default to true for the Admin / Accountant routes). Delete
 * defaults to Hostel Admin only (useMyPermission's explicit false default).
 *
 * The saved list shows exactly what the form edits (name, code, frequency,
 * generation day, grace days, start date, status, components / total), and
 * Create and Edit use the same form.
 */
export function FeePlansPanel({
  propertyId,
  canCreate = true,
  canEdit = true,
  filtersInSheet = false,
  collapseFormOnPhone = false,
  title = "Fee Templates",
}: {
  propertyId: string;
  canCreate?: boolean;
  canEdit?: boolean;
  /**
   * Phones (below md): the status filter (plus a sort choice) moves into a bottom "Filters"
   * sheet next to the search box. Desktop is unchanged. Off by default (Admin, Warden).
   */
  filtersInSheet?: boolean;
  /**
   * Phones (below md): keep the create form closed until "Create fee template" (or a card's
   * Edit) opens it, so the saved list comes first. Desktop is unchanged. Off by default.
   */
  collapseFormOnPhone?: boolean;
  /**
   * The page heading (an sr-only h1 under a hidden-title page chrome). Defaults to "Fee Templates"
   * (Admin, Warden); pass the name the role's nav and top bar use so all three match.
   */
  title?: string;
}) {
  const qc = useQueryClient();
  const deleteFn = useServerFn(deleteOrDeactivateFeePlan);
  const canDelete = useMyPermission("fee_plans_delete", false);
  const [editingPlan, setEditingPlan] = useState<FeePlanFormInput | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [sort, setSort] = useState<PlanSort>("newest");
  const [isPhoneFormOpen, setIsPhoneFormOpen] = useState(false);

  const q = useQuery({
    queryKey: ["fee_plans", propertyId],
    queryFn: async (): Promise<FeePlanRow[]> => {
      const { data, error } = await supabase
        .from("fee_plans")
        .select(
          "id, property_id, name, code, billing_frequency, due_day, grace_period_days, late_fee_type, late_fee_value, effective_from, effective_until, status, fee_plan_components(id, name, component_type, amount_paise, allow_zero_amount, is_refundable, is_taxable, tax_rate_basis_points, is_active, display_order)",
        )
        .eq("property_id", propertyId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw new Error("We couldn't load the fee templates. Please try again.");
      return data ?? [];
    },
  });

  const del = useMutation({
    mutationFn: (feePlanId: string) => deleteFn({ data: { fee_plan_id: feePlanId } }),
    onSuccess: (out, feePlanId) => {
      toast.success(
        out.mode === "deactivated"
          ? "This template still backs active allocations, so it was made inactive instead of deleted."
          : "Fee template deleted",
      );
      if (editingPlan?.id === feePlanId) setEditingPlan(null);
      setPendingDelete(null);
      qc.invalidateQueries({ queryKey: ["fee_plans", propertyId] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't delete the template"),
  });

  const rows = useMemo(() => q.data ?? [], [q.data]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const matching = rows.filter(
      (p) =>
        (status === "ALL" || p.status === status) &&
        (!needle || p.name.toLowerCase().includes(needle) || p.code.toLowerCase().includes(needle)),
    );
    if (sort === "newest") return matching;
    return [...matching].sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "en-IN")
        : sort === "total_desc"
          ? planTotal(b) - planTotal(a)
          : planTotal(a) - planTotal(b),
    );
  }, [rows, search, status, sort]);
  const sheetActiveCount = (status === "ALL" ? 0 : 1) + (sort === "newest" ? 0 : 1);
  // Phones with collapseFormOnPhone: the form shows only once opened (or while editing).
  const isFormHiddenOnPhone = collapseFormOnPhone && !editingPlan && !isPhoneFormOpen;

  const showForm = editingPlan ? canEdit : canCreate;

  // After a save / cancel the form goes back to its resting state; on phones with
  // collapseFormOnPhone that is closed, so the saved list comes first again.
  function closeForm() {
    setEditingPlan(null);
    if (collapseFormOnPhone) setIsPhoneFormOpen(false);
  }

  function scrollToForm() {
    requestAnimationFrame(() =>
      document
        .getElementById("fee-plan-form")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <FinancePageHeader
        icon={Layers}
        title={title}
        description="Create reusable billing templates for hostel fees and charges."
        actions={
          canCreate ? (
            <Button
              className="h-10 gap-2 rounded-xl px-4 font-semibold"
              onClick={() => {
                setEditingPlan(null);
                setIsPhoneFormOpen(true);
                setFocusKey((k) => k + 1);
                scrollToForm();
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Create fee template
            </Button>
          ) : null
        }
      />

      {showForm ? (
        <div className={cn("space-y-3", isFormHiddenOnPhone && "max-md:hidden")}>
          {collapseFormOnPhone && !editingPlan ? (
            <div className="flex justify-end md:hidden">
              <Button
                type="button"
                variant="ghost"
                className="h-10 gap-2 rounded-xl"
                onClick={() => setIsPhoneFormOpen(false)}
              >
                <X className="h-4 w-4" aria-hidden="true" /> Close form
              </Button>
            </div>
          ) : null}
          <FeePlanForm
            propertyId={propertyId}
            plan={editingPlan ?? undefined}
            focusKey={focusKey}
            onSaved={closeForm}
            onCancelEdit={closeForm}
            onCreated={collapseFormOnPhone ? () => setIsPhoneFormOpen(false) : undefined}
          />
        </div>
      ) : null}

      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <FinanceCardTitle
            icon={Layers}
            title="Saved Fee Templates"
            count={q.data ? rows.length : null}
            description={
              canEdit || canDelete
                ? "All fee templates in this property. Edit or delete them here."
                : "All fee templates in this property."
            }
          />
          <div
            className={cn(
              "flex w-full flex-col gap-2 sm:w-auto sm:flex-row",
              filtersInSheet && "max-md:flex-row",
            )}
          >
            <div
              className={cn("relative sm:w-64", filtersInSheet && "max-md:min-w-0 max-md:flex-1")}
            >
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type={filtersInSheet ? "search" : undefined}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates…"
                aria-label="Search fee templates by name or code"
                className="h-10 rounded-xl pl-9"
              />
            </div>
            {filtersInSheet ? (
              <FinanceFilterSheet
                className="md:hidden"
                title="Filter fee templates"
                description="Narrow the list by status and choose the order."
                activeCount={sheetActiveCount}
                resultsLabel="Show templates"
                onReset={() => {
                  setStatus("ALL");
                  setSort("newest");
                }}
              >
                <FilterChoiceGroup
                  label="Status"
                  value={status}
                  options={STATUS_FILTERS.map((s) => ({
                    value: s,
                    label: s === "ALL" ? "All statuses" : FEE_PLAN_STATUS_LABEL[s],
                  }))}
                  onChange={setStatus}
                />
                <FilterChoiceGroup
                  label="Sort by"
                  value={sort}
                  options={SORTS}
                  onChange={setSort}
                />
              </FinanceFilterSheet>
            ) : null}
            <Select
              value={status}
              onValueChange={(v) => setStatus(STATUS_FILTERS.find((s) => s === v) ?? "ALL")}
            >
              <SelectTrigger
                className={cn("h-10 rounded-xl sm:w-40", filtersInSheet && "max-md:hidden")}
                aria-label="Filter by status"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_FILTERS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s === "ALL" ? "All statuses" : FEE_PLAN_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {q.isLoading ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading fee templates">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          ) : q.isError ? (
            <div className="py-10 text-center" role="alert">
              <p className="text-sm text-muted-foreground">
                We couldn't load the fee templates. Please try again.
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}>
                Try again
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <Layers className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">
                {rows.length === 0 ? "No fee templates yet" : "No templates match"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {rows.length === 0
                  ? canCreate
                    ? "Create your first template above — rent, mess and deposit in one plan."
                    : "Fee templates for this property will appear here."
                  : "Try another search or status."}
              </p>
            </div>
          ) : (
            <>
              {/* Phones: one card per template (an eight-column table would only scroll sideways). */}
              <ul className="space-y-3 md:hidden">
                {filtered.map((p) => (
                  <FeePlanCard
                    key={p.id}
                    plan={p}
                    isEditing={editingPlan?.id === p.id}
                    onEdit={
                      canEdit
                        ? () => {
                            setEditingPlan(toFormInput(p));
                            scrollToForm();
                          }
                        : undefined
                    }
                    onDelete={
                      canDelete ? () => setPendingDelete({ id: p.id, name: p.name }) : undefined
                    }
                  />
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Template</TableHead>
                      <TableHead>Frequency</TableHead>
                      <TableHead>Due day</TableHead>
                      <TableHead>Grace</TableHead>
                      <TableHead>Starts from</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Components</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      {canEdit || canDelete ? (
                        <TableHead className="w-[1%] text-right">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((p) => (
                      <FeePlanTableRow
                        key={p.id}
                        plan={p}
                        hasActions={canEdit || canDelete}
                        isEditing={editingPlan?.id === p.id}
                        onEdit={
                          canEdit
                            ? () => {
                                setEditingPlan(toFormInput(p));
                                scrollToForm();
                              }
                            : undefined
                        }
                        onDelete={
                          canDelete ? () => setPendingDelete({ id: p.id, name: p.name }) : undefined
                        }
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{pendingDelete?.name ?? "this template"}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Invoices and payments already generated from this template are never affected. If it
              still backs an active allocation, it's made inactive instead so current residents keep
              billing correctly; otherwise it's removed from this list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={del.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (pendingDelete) del.mutate(pendingDelete.id);
              }}
              disabled={del.isPending}
            >
              {del.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** One saved template as a card (phones): the same attributes as the table row. */
function FeePlanCard({
  plan: p,
  isEditing,
  onEdit,
  onDelete,
}: {
  plan: FeePlanRow;
  isEditing: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const comps = activeComponents(p);
  const total = comps.reduce((s, c) => s + c.amount_paise, 0);
  return (
    <li
      className={cn(
        "space-y-3 rounded-2xl border border-border/80 bg-card p-4",
        isEditing && "border-primary/40 bg-primary/5",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Building2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-foreground" title={p.name}>
            {p.name}
          </p>
          <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
        </div>
        <FeePlanStatusPill status={p.status} className="shrink-0" />
      </div>
      {comps.length > 0 ? (
        <ul className="space-y-1 rounded-xl bg-muted/50 p-2.5 text-sm" aria-label="Components">
          {comps.map((c) => (
            <li key={c.id} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-muted-foreground">{c.name}</span>
              <span className="shrink-0 tabular-nums text-foreground">
                {formatInr(c.amount_paise)}
              </span>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 border-t border-border/60 pt-1 font-semibold">
            <span className="text-foreground">Total</span>
            <span className="tabular-nums text-foreground">{formatInr(total)}</span>
          </li>
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No components</p>
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        <div>
          <dt className="text-muted-foreground">Frequency</dt>
          <dd className="text-foreground">{billingFrequencyLabel(p.billing_frequency)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Starts from</dt>
          <dd className="text-foreground">{fullDate(p.effective_from)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Due day</dt>
          <dd className="tabular-nums text-foreground">{p.due_day}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Grace</dt>
          <dd className="tabular-nums text-foreground">
            {p.grace_period_days} day{p.grace_period_days === 1 ? "" : "s"}
          </dd>
        </div>
      </dl>
      {onEdit || onDelete ? (
        <div className="flex gap-2 border-t border-border/60 pt-3">
          {onEdit ? (
            <Button
              type="button"
              variant="outline"
              className="h-10 flex-1 rounded-xl"
              onClick={onEdit}
              aria-label={`Edit ${p.name}`}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" /> Edit
            </Button>
          ) : null}
          {onDelete ? (
            <Button
              type="button"
              variant="outline"
              className="h-10 flex-1 rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onDelete}
              aria-label={`Delete ${p.name}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** One saved template: the same attributes the form edits, one per column. */
function FeePlanTableRow({
  plan: p,
  hasActions,
  isEditing,
  onEdit,
  onDelete,
}: {
  plan: FeePlanRow;
  hasActions: boolean;
  isEditing: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const comps = activeComponents(p);
  const total = comps.reduce((s, c) => s + c.amount_paise, 0);
  const breakdown = comps.map((c) => `${c.name}: ${formatInr(c.amount_paise)}`).join(" · ");
  return (
    <TableRow className={cn(isEditing && "bg-primary/5 hover:bg-primary/10")}>
      <TableCell>
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="max-w-[220px] truncate font-semibold text-foreground" title={p.name}>
              {p.name}
            </p>
            <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5 text-foreground">
          <CalendarRange className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {billingFrequencyLabel(p.billing_frequency)}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-foreground">{p.due_day}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-foreground">
        {p.grace_period_days} day{p.grace_period_days === 1 ? "" : "s"}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {fullDate(p.effective_from)}
      </TableCell>
      <TableCell>
        <FeePlanStatusPill status={p.status} />
      </TableCell>
      <TableCell className="max-w-[220px]">
        <span className="block truncate text-foreground" title={breakdown}>
          {comps.length > 0 ? comps.map((c) => c.name).join(", ") : "—"}
        </span>
        <span className="block text-xs text-muted-foreground">
          {comps.length} component{comps.length === 1 ? "" : "s"}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
        {formatInr(total)}
      </TableCell>
      {hasActions ? (
        <TableCell>
          <div className="flex items-center justify-end gap-1.5">
            {onEdit ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 rounded-lg"
                onClick={onEdit}
                aria-label={`Edit ${p.name}`}
                title="Edit"
              >
                <Pencil className="h-4 w-4" />
              </Button>
            ) : null}
            {onDelete ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 rounded-lg border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={onDelete}
                aria-label={`Delete ${p.name}`}
                title="Delete"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
        </TableCell>
      ) : null}
    </TableRow>
  );
}
