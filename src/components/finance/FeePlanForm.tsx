import { useEffect, useState, type ReactNode } from "react";
import { useFieldArray, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CalendarDays,
  CalendarRange,
  Check,
  Clock,
  FilePen,
  FilePlus2,
  FileText,
  GripVertical,
  IndianRupee,
  Info,
  Layers,
  Loader2,
  Plus,
  Receipt,
  ShieldCheck,
  Table2,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DATE_INPUT_CLASS } from "@/components/hostel/students/StudentChargeFields";
import { formatInr } from "@/lib/finance";
import { upsertFeePlan } from "@/lib/finance.functions";
import {
  BILLED_COMPONENT_TYPES,
  BILLING_FREQUENCY_LABEL,
  COMPONENT_TYPE_LABEL,
  FEE_PLAN_STATUS_LABEL,
  ordinalDay,
} from "@/lib/fee-plan-display";
import { cn } from "@/lib/utils";
import {
  billingFrequencyEnum,
  componentTypeEnum,
  feePlanFormSchema,
  type FeePlanFormInput,
} from "@/schemas/finance";

const FEE_PLAN_STATUSES = ["DRAFT", "ACTIVE", "INACTIVE", "ARCHIVED"] as const;

function emptyComponent(allowZero: boolean): FeePlanFormInput["components"][number] {
  return {
    name: "",
    component_type: "RENT",
    amount_paise: 0,
    allow_zero_amount: allowZero,
    is_refundable: false,
    is_taxable: false,
    tax_rate_basis_points: 0,
  };
}

function blankValues(propertyId: string): FeePlanFormInput {
  return {
    property_id: propertyId,
    name: "",
    code: "",
    billing_frequency: "MONTHLY",
    due_day: 1,
    grace_period_days: 3,
    late_fee_type: "NONE",
    late_fee_value: 0,
    status: "ACTIVE",
    effective_from: new Date().toISOString().slice(0, 10),
    components: [{ ...emptyComponent(false), name: "Rent" }],
  };
}

/** Rupee text for an amount input ("5000.00"); blank for 0 so typing doesn't start with a 0. */
function rupeesText(paise: number) {
  return paise === 0 ? "" : (paise / 100).toFixed(2);
}

/** Typed rupees -> paise, without float drift ("5000.5" -> 500050). Invalid text -> 0. */
function rupeesToPaise(text: string) {
  const m = /^(\d{0,8})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!m) return 0;
  return Number(m[1] || "0") * 100 + Number(((m[2] ?? "") + "00").slice(0, 2));
}

/**
 * Create / edit a fee template. Create and Edit are the same form with the
 * same fields (the ones the Saved Fee Templates list shows): name, code,
 * billing frequency, invoice generation day, grace days, start date, status
 * and the components. Fields the list doesn't show (late fee, end date, tax
 * and refundable flags) aren't edited here and are carried over unchanged on
 * edit. A live Template Summary sits beside the form.
 */
export function FeePlanForm({
  propertyId,
  plan,
  focusKey,
  onSaved,
  onCancelEdit,
  onCreated,
}: {
  propertyId: string;
  /** Present in edit mode — prefills the form and edits this plan in place. */
  plan?: FeePlanFormInput;
  /** Changing it focuses the name field (the header's "Create fee template" button). */
  focusKey?: number;
  /** Called after an edit is saved. */
  onSaved?: () => void;
  onCancelEdit?: () => void;
  /** Optional: called after a new template is created (the form has already been cleared). */
  onCreated?: () => void;
}) {
  const qc = useQueryClient();
  const submit = useServerFn(upsertFeePlan);
  const isEdit = !!plan?.id;
  const form = useForm<FeePlanFormInput>({
    resolver: zodResolver(feePlanFormSchema) as never,
    defaultValues: plan ?? blankValues(propertyId),
  });
  const { fields, append, remove, move } = useFieldArray({
    control: form.control,
    name: "components",
  });
  // Amount inputs keep the typed text (so "50." can be typed); paise is derived on change.
  const [amountText, setAmountText] = useState<Record<string, string>>({});
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    form.reset(plan ?? blankValues(propertyId));
    setAmountText({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id, propertyId]);

  useEffect(() => {
    if (focusKey) form.setFocus("name");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const m = useMutation({
    mutationFn: async (values: FeePlanFormInput) => submit({ data: values }),
    onSuccess: (_out, values) => {
      toast.success(
        isEdit
          ? `“${values.name}” updated`
          : values.status === "DRAFT"
            ? `“${values.name}” saved as a draft`
            : `“${values.name}” created`,
      );
      qc.invalidateQueries({ queryKey: ["fee_plans"] });
      setAmountText({});
      if (isEdit) onSaved?.();
      else {
        form.reset(blankValues(propertyId));
        onCreated?.();
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save the fee template"),
  });

  const save = (asDraft: boolean) =>
    form.handleSubmit((v) => m.mutate(asDraft ? { ...v, status: "DRAFT" } : v))();

  const errors = form.formState.errors;
  const components = useWatch({ control: form.control, name: "components" }) ?? [];
  const allowZero = components.length > 0 && components.every((c) => c.allow_zero_amount);
  const isBusy = m.isPending;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
      <Card
        id="fee-plan-form"
        className="scroll-mt-24 rounded-2xl border-border/80 p-4 shadow-card-ambient sm:p-6"
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
          className="space-y-6"
        >
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              {isEdit ? (
                <FilePen className="h-5 w-5" aria-hidden="true" />
              ) : (
                <FilePlus2 className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-foreground sm:text-xl">
                {isEdit ? "Edit Fee Template" : "Create Fee Template"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {isEdit
                  ? "Change billing details, components and rules. Invoices already issued are not affected."
                  : "Define billing details, components, and rules for a reusable fee template."}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
            <TemplateField
              icon={FileText}
              label="Template Name"
              hint="A clear, descriptive name for this fee template."
              htmlFor="fee-plan-name"
              error={errors.name?.message}
              isRequired
            >
              <Input
                id="fee-plan-name"
                placeholder="e.g. Standard Rent Plan"
                disabled={isBusy}
                {...form.register("name")}
              />
            </TemplateField>
            <TemplateField
              icon={Tag}
              label="Code"
              hint="A short, unique code for reference (e.g. STD-RENT)."
              htmlFor="fee-plan-code"
              error={errors.code?.message}
              isRequired
            >
              <Input
                id="fee-plan-code"
                placeholder="e.g. STD-RENT"
                autoComplete="off"
                className="uppercase placeholder:normal-case"
                disabled={isBusy}
                {...form.register("code", {
                  setValueAs: (v: string) => v.toUpperCase(),
                })}
              />
            </TemplateField>
            <TemplateField
              icon={CalendarRange}
              label="Billing Frequency"
              hint="How often this fee is charged."
              htmlFor="fee-plan-frequency"
              isRequired
            >
              <Select
                disabled={isBusy}
                value={form.watch("billing_frequency")}
                onValueChange={(v) => {
                  const parsed = billingFrequencyEnum.safeParse(v);
                  if (parsed.success) form.setValue("billing_frequency", parsed.data);
                }}
              >
                <SelectTrigger id="fee-plan-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {billingFrequencyEnum.options.map((x) => (
                    <SelectItem key={x} value={x}>
                      {BILLING_FREQUENCY_LABEL[x]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </TemplateField>
            <TemplateField
              icon={CalendarDays}
              label="Invoice Generation Day (1–28)"
              hint="Day of the month to generate the invoice."
              htmlFor="fee-plan-due-day"
              error={errors.due_day ? "Enter a day from 1 to 28" : undefined}
              isRequired
            >
              <Input
                id="fee-plan-due-day"
                type="number"
                inputMode="numeric"
                min={1}
                max={28}
                disabled={isBusy}
                {...form.register("due_day", { valueAsNumber: true })}
              />
            </TemplateField>
            <TemplateField
              icon={Clock}
              label="Grace Days"
              hint="Additional days allowed after the due date."
              htmlFor="fee-plan-grace-days"
              error={errors.grace_period_days ? "Enter 0 to 30 days" : undefined}
            >
              <Input
                id="fee-plan-grace-days"
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                disabled={isBusy}
                {...form.register("grace_period_days", { valueAsNumber: true })}
              />
            </TemplateField>
            <TemplateField
              icon={CalendarDays}
              label="Plan Starts From"
              hint="The date from which this plan will be active."
              htmlFor="fee-plan-effective-from"
              error={errors.effective_from ? "Choose a start date" : undefined}
              isRequired
            >
              <Input
                id="fee-plan-effective-from"
                type="date"
                className={DATE_INPUT_CLASS}
                disabled={isBusy}
                {...form.register("effective_from")}
              />
            </TemplateField>
            <TemplateField
              icon={ShieldCheck}
              label="Status"
              hint="Whether this template is active and can be used."
              htmlFor="fee-plan-status"
              isRequired
            >
              <Select
                disabled={isBusy}
                value={form.watch("status")}
                onValueChange={(v) => {
                  const next = FEE_PLAN_STATUSES.find((s) => s === v);
                  if (next) form.setValue("status", next);
                }}
              >
                <SelectTrigger id="fee-plan-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FEE_PLAN_STATUSES.map((x) => (
                    <SelectItem key={x} value={x}>
                      {FEE_PLAN_STATUS_LABEL[x]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </TemplateField>
          </div>

          <section
            className="space-y-3 border-t border-border/80 pt-5"
            aria-labelledby="fee-comp-h"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Layers className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 id="fee-comp-h" className="text-base font-semibold text-foreground">
                    Fee Components
                  </h3>
                  <p className="text-xs text-muted-foreground sm:text-sm">
                    Add one or more fee components (e.g., Rent, Mess, Deposit) with their amounts.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-xl"
                disabled={isBusy || fields.length >= 20}
                onClick={() => append(emptyComponent(allowZero))}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Add Component
              </Button>
            </div>

            <div className="overflow-hidden rounded-xl border border-border/80">
              <div
                className="hidden grid-cols-[28px_minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1fr)_40px] items-center gap-3 border-b border-border/80 bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid"
                aria-hidden="true"
              >
                <span />
                <span>
                  Component Name <span className="text-destructive">*</span>
                </span>
                <span className="flex items-center gap-1">
                  Type <span className="text-destructive">*</span>
                  <TypeInfoTip />
                </span>
                <span>
                  Amount (₹) <span className="text-destructive">*</span>
                </span>
                <span />
              </div>
              <ul className="divide-y divide-border/60">
                {fields.map((f, i) => {
                  const rowErrors = errors.components?.[i];
                  const paise = components[i]?.amount_paise ?? 0;
                  return (
                    <li
                      key={f.id}
                      onDragOver={(e) => {
                        if (dragIndex === null) return;
                        e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null && dragIndex !== i) move(dragIndex, i);
                        setDragIndex(null);
                      }}
                      className={cn(
                        "space-y-1.5 bg-card px-3 py-2.5",
                        dragIndex === i && "opacity-50",
                      )}
                    >
                      <div className="grid grid-cols-[28px_minmax(0,1fr)_40px] items-center gap-x-3 gap-y-2 sm:grid-cols-[28px_minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1fr)_40px]">
                        <span
                          draggable={!isBusy && fields.length > 1}
                          onDragStart={() => setDragIndex(i)}
                          onDragEnd={() => setDragIndex(null)}
                          className={cn(
                            "row-span-3 grid h-9 w-7 place-items-center self-start rounded-md text-muted-foreground sm:row-span-1 sm:self-center",
                            fields.length > 1 &&
                              "cursor-grab hover:bg-muted active:cursor-grabbing",
                          )}
                          title={fields.length > 1 ? "Drag to reorder" : undefined}
                          aria-hidden="true"
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>
                        <Input
                          className="col-start-2 row-start-1"
                          aria-label={`Component ${i + 1} name`}
                          aria-invalid={!!rowErrors?.name}
                          placeholder="e.g. Rent"
                          disabled={isBusy}
                          {...form.register(`components.${i}.name`)}
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="col-start-3 row-start-1 h-9 w-9 text-destructive hover:bg-destructive/10 hover:text-destructive sm:col-start-5"
                          disabled={isBusy || fields.length <= 1}
                          title={
                            fields.length <= 1
                              ? "A template needs at least one component"
                              : "Remove"
                          }
                          onClick={() => remove(i)}
                          aria-label={`Remove component ${i + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                        <div className="col-start-2 sm:col-start-3 sm:row-start-1">
                          <Select
                            disabled={isBusy}
                            value={components[i]?.component_type ?? "RENT"}
                            onValueChange={(v) => {
                              const parsed = componentTypeEnum.safeParse(v);
                              if (parsed.success)
                                form.setValue(`components.${i}.component_type`, parsed.data);
                            }}
                          >
                            <SelectTrigger aria-label={`Component ${i + 1} type`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {componentTypeEnum.options.map((x) => (
                                <SelectItem key={x} value={x}>
                                  {COMPONENT_TYPE_LABEL[x]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="relative col-start-2 sm:col-start-4 sm:row-start-1">
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
                          >
                            ₹
                          </span>
                          <Input
                            aria-label={`Component ${i + 1} amount in rupees`}
                            aria-invalid={!!rowErrors?.amount_paise}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            className="pl-7 tabular-nums"
                            placeholder="0.00"
                            disabled={isBusy}
                            value={amountText[f.id] ?? rupeesText(paise)}
                            onChange={(e) => {
                              const text = e.target.value.replace(/[^\d.]/g, "");
                              setAmountText((prev) => ({ ...prev, [f.id]: text }));
                              form.setValue(`components.${i}.amount_paise`, rupeesToPaise(text), {
                                shouldValidate: form.formState.isSubmitted,
                              });
                            }}
                            onBlur={() =>
                              setAmountText((prev) => {
                                const next = { ...prev };
                                delete next[f.id];
                                return next;
                              })
                            }
                          />
                        </div>
                      </div>
                      {rowErrors?.name || rowErrors?.amount_paise ? (
                        <p className="pl-10 text-xs font-medium text-destructive">
                          {rowErrors.name ? "Enter a component name. " : ""}
                          {rowErrors.amount_paise?.message ?? ""}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
            {errors.components?.root?.message || errors.components?.message ? (
              <p className="text-xs font-medium text-destructive">Add at least one component.</p>
            ) : null}

            <div className="flex items-center gap-2">
              <Checkbox
                id="fee-plan-allow-zero"
                checked={allowZero}
                disabled={isBusy}
                onCheckedChange={(v) =>
                  components.forEach((_, i) =>
                    form.setValue(`components.${i}.allow_zero_amount`, v === true, {
                      shouldValidate: form.formState.isSubmitted,
                    }),
                  )
                }
              />
              <Label
                htmlFor="fee-plan-allow-zero"
                className="text-sm font-normal text-muted-foreground"
              >
                Allow zero amount (intentional zero-charge component)
              </Label>
              <InfoTip text="Leave this off to catch a forgotten amount. Turn it on only when a component is meant to be free." />
            </div>
          </section>

          <div className="flex flex-col-reverse gap-2 border-t border-border/80 pt-5 sm:flex-row sm:justify-end">
            {isEdit ? (
              <Button
                type="button"
                variant="ghost"
                className="h-10 rounded-xl"
                disabled={isBusy}
                onClick={() => onCancelEdit?.()}
              >
                Cancel
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl"
              disabled={isBusy}
              onClick={() => save(true)}
            >
              <FilePen className="h-4 w-4" aria-hidden="true" /> Save as draft
            </Button>
            <Button type="submit" className="h-10 rounded-xl px-5 font-semibold" disabled={isBusy}>
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" aria-hidden="true" />
              )}
              {isBusy ? "Saving…" : isEdit ? "Save changes" : "Create fee template"}
            </Button>
          </div>
        </form>
      </Card>

      <TemplateSummary control={form.control} />
    </div>
  );
}

function TemplateField({
  icon: Icon,
  label,
  hint,
  htmlFor,
  error,
  isRequired = false,
  children,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  htmlFor: string;
  error?: string;
  isRequired?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Label htmlFor={htmlFor} className="text-sm font-semibold">
        {label}
        {isRequired ? (
          <span aria-hidden="true" className="ml-0.5 text-destructive">
            *
          </span>
        ) : null}
      </Label>
      <p className="mb-1.5 text-xs text-muted-foreground">{hint}</p>
      <div className="flex items-center gap-2.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {error ? (
        <p className="mt-1 pl-[50px] text-xs font-medium text-destructive">{error}</p>
      ) : null}
    </div>
  );
}

function InfoTip({ text }: { text: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="grid h-5 w-5 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={text}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function TypeInfoTip() {
  return (
    <InfoTip text="Rent, Mess, Maintenance and Other are billed on every invoice. Deposit, One-time and Late fee components are charged separately." />
  );
}

/** Live overview of the template being edited. */
function TemplateSummary({ control }: { control: Control<FeePlanFormInput> }) {
  const v = useWatch({ control });
  const comps = v.components ?? [];
  const total = comps.reduce((s, c) => s + (c?.amount_paise ?? 0), 0);
  const billed = comps.reduce(
    (s, c) =>
      c?.component_type && BILLED_COMPONENT_TYPES.includes(c.component_type)
        ? s + (c.amount_paise ?? 0)
        : s,
    0,
  );
  const grace =
    typeof v.grace_period_days === "number" && !Number.isNaN(v.grace_period_days)
      ? v.grace_period_days
      : 0;
  const dueDay = typeof v.due_day === "number" && !Number.isNaN(v.due_day) ? v.due_day : null;

  return (
    <Card className="rounded-2xl border-border/80 p-4 shadow-card-ambient xl:sticky xl:top-20">
      <div className="flex items-center gap-3 rounded-xl bg-primary/5 p-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Table2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">Template Summary</h2>
          <p className="text-xs text-muted-foreground">A quick overview of this fee template.</p>
        </div>
      </div>
      <dl className="mt-2 divide-y divide-border/60">
        <SummaryRow icon={CalendarRange} label="Billing Frequency">
          <span className="rounded-full bg-success/10 px-2.5 py-0.5 text-xs font-semibold text-success">
            {v.billing_frequency ? BILLING_FREQUENCY_LABEL[v.billing_frequency] : "—"}
          </span>
        </SummaryRow>
        <SummaryRow icon={CalendarDays} label="Invoice Due Day">
          <span className="font-semibold text-primary">
            {dueDay && dueDay >= 1 && dueDay <= 28 ? ordinalDay(dueDay) : "—"}
          </span>
        </SummaryRow>
        <SummaryRow icon={Clock} label="Grace Period">
          <span className="font-semibold text-primary">
            {grace} day{grace === 1 ? "" : "s"}
          </span>
        </SummaryRow>
        <SummaryRow icon={Layers} label="Components">
          <span className="font-semibold text-primary tabular-nums">{comps.length}</span>
        </SummaryRow>
        <SummaryRow icon={Receipt} label="Billed per invoice">
          <span className="font-semibold text-foreground tabular-nums">{formatInr(billed)}</span>
        </SummaryRow>
        <SummaryRow icon={IndianRupee} label="Total Amount">
          <span className="rounded-full bg-success/10 px-2.5 py-0.5 text-sm font-bold text-success tabular-nums">
            {formatInr(total)}
          </span>
        </SummaryRow>
      </dl>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-primary/5 p-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        This summary updates automatically as you make changes. Deposit, one-time and late-fee
        components are not part of the recurring invoice.
      </p>
    </Card>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <dt className="flex min-w-0 items-center gap-2.5 text-sm text-foreground">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="shrink-0 text-sm">{children}</dd>
    </div>
  );
}
