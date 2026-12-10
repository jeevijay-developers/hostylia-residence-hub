import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Bell,
  Building2,
  CalendarDays,
  CircleCheck,
  Clock,
  CreditCard,
  Hourglass,
  Landmark,
  Loader2,
  MapPin,
  Palette,
  PauseCircle,
  RotateCw,
  Save,
  Settings,
  ShieldCheck,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { ModuleCardTitle, ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { DATE_INPUT_CLASS } from "@/components/hostel/students/StudentChargeFields";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/hostel/PropertyLocationPickers";
import { AppearanceSettingsCard } from "@/components/settings/AppearanceSettingsCard";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { updateOrganization, updatePropertySettings } from "@/lib/admin-staff.functions";
import { usePropertySlug } from "@/lib/admin-properties";
import { formatInr } from "@/lib/finance";
import { cancelMySubscription } from "@/lib/hostel.functions";
import { IST_TIME_ZONE, formatIstDate } from "@/lib/ist";
import { allTimeZones, isValidTimeZone, timeZoneOffsetLabel } from "@/lib/locations";
import { relevantEndDate } from "@/lib/subscription-expiry";
import { useResolvedRole } from "@/lib/user-role";
import { cn, getErrorMessage } from "@/lib/utils";
import { usePropertyStore } from "@/stores/property-store";
import {
  organizationSettingsSchema,
  readRegisteredAddress,
  type RegisteredAddress,
} from "@/schemas/settings";
import { CANCELLATION_REASON_LABELS, cancellationReasonSchema } from "@/schemas/subscription";
import type { CancellationReason } from "@/schemas/subscription";

const SETTINGS_TABS = ["property", "organization", "billing", "appearance"] as const;

export const Route = createFileRoute("/_authenticated/admin/settings")({
  // Optional deep link to a tab (e.g. the Dashboard's plan-expiry banner opens
  // ?tab=billing). Omitted or unknown values fall back to the Property tab.
  validateSearch: (search: Record<string, unknown>): { tab?: (typeof SETTINGS_TABS)[number] } => {
    const tab = SETTINGS_TABS.find((t) => t === search.tab);
    return tab ? { tab } : {};
  },
  head: () => ({ meta: [{ title: "Settings — Hostylia" }] }),
  component: AdminSettingsPage,
});

const TAB_META: Record<(typeof SETTINGS_TABS)[number], { label: string; icon: LucideIcon }> = {
  property: { label: "Property", icon: Building2 },
  organization: { label: "Organization", icon: Landmark },
  billing: { label: "Billing", icon: CreditCard },
  appearance: { label: "Appearance", icon: Palette },
};

function AdminSettingsPage() {
  const { data: role } = useResolvedRole();
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  const tenantId = role?.tenantId ?? null;
  const { tab } = Route.useSearch();

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={Settings}
        title="Settings"
        description="Property preferences, your organization's legal details, your Hostylia plan and how your dashboard looks"
      />
      <Tabs key={tab ?? "property"} defaultValue={tab ?? "property"} className="space-y-4">
        <div className="overflow-x-auto [scrollbar-width:none]">
          <TabsList className="h-auto gap-1 rounded-xl p-1">
            {SETTINGS_TABS.map((t) => {
              const Icon = TAB_META[t].icon;
              return (
                <TabsTrigger
                  key={t}
                  value={t}
                  className="gap-1.5 rounded-lg px-3 py-1.5 data-[state=active]:text-primary"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {TAB_META[t].label}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        <TabsContent value="property" className="mt-0 focus-visible:outline-none">
          {propertyId ? (
            // Keyed so switching property remounts the form: no state from the
            // previous property can be saved against the new one.
            <PropertyForm key={propertyId} propertyId={propertyId} />
          ) : (
            <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
              Choose a property from the sidebar first.
            </p>
          )}
        </TabsContent>
        <TabsContent value="organization" className="mt-0 focus-visible:outline-none">
          {tenantId ? <OrgForm tenantId={tenantId} /> : <SettingsSkeleton />}
        </TabsContent>
        <TabsContent value="billing" className="mt-0 focus-visible:outline-none">
          {tenantId ? <BillingTab tenantId={tenantId} /> : <SettingsSkeleton />}
        </TabsContent>
        <TabsContent value="appearance" className="mt-0 focus-visible:outline-none">
          {/* Device-level, so it needs no tenant/property and never loads. */}
          <AppearanceSettingsCard className="max-w-2xl" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading settings">
      <Skeleton className="h-16 w-full rounded-2xl" />
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}

/** Label + control + hint / error, the standard settings field layout. */
function SettingsField({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function SaveButton({
  isSaving,
  disabled,
  onClick,
}: {
  isSaving: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      type={onClick ? "button" : "submit"}
      onClick={onClick}
      disabled={isSaving || disabled}
      className="h-10 gap-2 rounded-xl px-5 font-semibold"
    >
      {isSaving ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Save className="h-4 w-4" aria-hidden="true" />
      )}
      {isSaving ? "Saving…" : "Save changes"}
    </Button>
  );
}

/** Error card for a settings query that failed, with a working retry. */
function SettingsLoadError({
  message,
  isRetrying,
  onRetry,
}: {
  message: string;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-4 rounded-2xl border border-destructive/40 bg-destructive/5 p-6 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
        <p className="text-sm font-medium text-destructive">{message}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={isRetrying}
        className="shrink-0 gap-2 rounded-xl"
      >
        {isRetrying ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <RotateCw className="h-4 w-4" aria-hidden="true" />
        )}
        {isRetrying ? "Retrying…" : "Try again"}
      </Button>
    </div>
  );
}

/** `settings.curfew_time` from the properties.settings JSON, if it is a string. */
function readCurfewTime(settings: Json | null | undefined): string | null {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return null;
  const v = settings.curfew_time;
  return typeof v === "string" && v ? v.slice(0, 5) : null;
}

function PropertyForm({ propertyId }: { propertyId: string }) {
  const qc = useQueryClient();
  const updateFn = useServerFn(updatePropertySettings);
  const slugQ = usePropertySlug(propertyId);
  const propertyQ = useQuery({
    queryKey: ["property-settings", propertyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties")
        .select("id,name,timezone,settings")
        .eq("id", propertyId)
        .single();
      if (error) throw new Error("We couldn't load this property's settings.");
      return data;
    },
  });
  const data = propertyQ.data;
  const [curfewTime, setCurfewTime] = useState("21:00");
  const [timezone, setTimezone] = useState(IST_TIME_ZONE);
  // Id of the property row the form state was last seeded from. Save stays
  // disabled until it matches, so the initial defaults (IST / 21:00) can never
  // overwrite a property's real timezone and curfew.
  const [seededFor, setSeededFor] = useState<string | null>(null);

  useEffect(() => {
    if (data) {
      setCurfewTime(readCurfewTime(data.settings) ?? "21:00");
      setTimezone(data.timezone || IST_TIME_ZONE);
      setSeededFor(data.id);
    }
  }, [data]);

  const isFormReady = data?.id === propertyId && seededFor === propertyId;

  const timeZoneOptions = useMemo(() => {
    const zones = allTimeZones();
    const ordered = zones.includes(timezone) ? zones : [timezone, ...zones];
    return ordered.map((z) => ({
      value: z,
      label: z.replace(/_/g, " "),
      hint: timeZoneOffsetLabel(z),
    }));
  }, [timezone]);

  const curfewError = curfewTime ? undefined : "Enter a curfew time";
  const timezoneError = isValidTimeZone(timezone) ? undefined : "Choose a time zone from the list";

  const save = useMutation({
    mutationFn: () => {
      if (!isFormReady) throw new Error("Property settings are still loading");
      if (curfewError) throw new Error(curfewError);
      if (timezoneError) throw new Error(timezoneError);
      return updateFn({
        data: { property_id: propertyId, curfew_time: curfewTime, timezone },
      });
    },
    onSuccess: () => {
      toast.success("Property settings saved");
      qc.invalidateQueries({ queryKey: ["property-settings", propertyId] });
      // Everything that reads properties.timezone for this property.
      qc.invalidateQueries({ queryKey: ["property-timezone"] });
      qc.invalidateQueries({ queryKey: ["admin-dashboard-property"] });
      qc.invalidateQueries({ queryKey: ["property-by-slug"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not save property settings")),
  });

  if (propertyQ.isError) {
    return (
      <SettingsLoadError
        message={getErrorMessage(propertyQ.error, "We couldn't load this property's settings.")}
        isRetrying={propertyQ.isFetching}
        onRetry={() => void propertyQ.refetch()}
      />
    );
  }
  if (!isFormReady) return <SettingsSkeleton />;

  return (
    <Card className="rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-3">
        <ModuleCardTitle
          icon={Building2}
          title="Property settings"
          description={`Preferences for ${data?.name ?? "this property"}`}
        />
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {/* Compact columns: a short time field, the time-zone picker, and the notice
              hint filling the rest of the row on wide screens. */}
          <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] lg:grid-cols-[13rem_22rem_minmax(0,1fr)]">
            <SettingsField
              id="property-curfew"
              label="Curfew time"
              error={curfewError}
              hint="Gate entries after this time are flagged as late."
            >
              <Input
                id="property-curfew"
                type="time"
                className={cn("h-10 cursor-pointer rounded-xl", DATE_INPUT_CLASS)}
                value={curfewTime}
                disabled={save.isPending}
                onChange={(e) => setCurfewTime(e.target.value)}
                // Open the clock from anywhere in the field, not only the icon.
                onClick={(e) => {
                  try {
                    e.currentTarget.showPicker();
                  } catch {
                    // Browsers without showPicker keep native typing / icon behaviour.
                  }
                }}
              />
            </SettingsField>
            <SettingsField
              id="property-timezone"
              label="Time zone"
              error={timezoneError}
              hint="Used for attendance dates, curfew and gate-pass times."
            >
              <SearchableSelect
                id="property-timezone"
                value={timezone}
                options={timeZoneOptions}
                onChange={setTimezone}
                placeholder="Choose the time zone"
                searchPlaceholder="Search time zones, e.g. Kolkata…"
                emptyText="No time zone matches that search."
                icon={
                  <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                }
              />
            </SettingsField>

            <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/30 p-3 sm:col-span-2 lg:col-span-1 lg:mt-6">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Bell className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Notice channels</p>
                <p className="text-sm text-muted-foreground">
                  Default notice channels are set in this property&apos;s{" "}
                  {slugQ.data ? (
                    <Link
                      to="/admin/properties/$slug/notices"
                      params={{ slug: slugQ.data }}
                      className="inline-flex items-center gap-1 rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Notices tab
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  ) : (
                    "Notices tab"
                  )}
                  .
                </p>
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-border/60 pt-4">
            <SaveButton isSaving={save.isPending} disabled={!!curfewError || !!timezoneError} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

type OrgFields = {
  legal_name: string;
  gstin: string;
  billing_email: string;
  billing_phone: string;
} & Required<{ [K in keyof RegisteredAddress]: string }>;

const EMPTY_ORG: OrgFields = {
  legal_name: "",
  gstin: "",
  billing_email: "",
  billing_phone: "",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postal_code: "",
};

function OrgForm({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const updateFn = useServerFn(updateOrganization);
  const orgQ = useQuery({
    queryKey: ["organization", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("organizations")
        .select("id,legal_name,gstin,billing_email,billing_phone,registered_address")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your organization details.");
      return data;
    },
  });
  const org = orgQ.data;
  const [v, setV] = useState<OrgFields>(EMPTY_ORG);
  const [isSubmitted, setIsSubmitted] = useState(false);
  // Save stays off until the form holds this organization's real values (never the blanks).
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const patch = (next: Partial<OrgFields>) => setV((cur) => ({ ...cur, ...next }));

  useEffect(() => {
    if (!org) return;
    setV({
      legal_name: org.legal_name ?? "",
      gstin: org.gstin ?? "",
      billing_email: org.billing_email ?? "",
      billing_phone: org.billing_phone ?? "",
      ...readRegisteredAddress(org.registered_address),
    });
    setSeededFor(org.id);
  }, [org]);

  const parsed = organizationSettingsSchema.safeParse({
    organization_id: org?.id ?? "00000000-0000-0000-0000-000000000000",
    legal_name: v.legal_name,
    gstin: v.gstin,
    billing_email: v.billing_email,
    billing_phone: v.billing_phone,
    registered_address: {
      line1: v.line1,
      line2: v.line2,
      city: v.city,
      state: v.state,
      postal_code: v.postal_code,
    },
  });
  const errors: Partial<Record<keyof OrgFields, string>> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = (issue.path[0] === "registered_address" ? issue.path[1] : issue.path[0]) as
        keyof OrgFields | undefined;
      if (key && !errors[key]) errors[key] = issue.message;
    }
  }
  const shown = isSubmitted ? errors : {};
  const isReady = !!org && seededFor === org.id;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success || !org) throw new Error("Check the highlighted fields");
      return updateFn({ data: parsed.data });
    },
    onSuccess: () => {
      toast.success("Organization details saved");
      setIsSubmitted(false);
      qc.invalidateQueries({ queryKey: ["organization", tenantId] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not save organization details")),
  });

  if (orgQ.isLoading) return <SettingsSkeleton />;
  if (orgQ.isError) {
    return (
      <SettingsLoadError
        message={getErrorMessage(orgQ.error, "We couldn't load your organization details.")}
        isRetrying={orgQ.isFetching}
        onRetry={() => void orgQ.refetch()}
      />
    );
  }
  if (!org) {
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        No organization record exists for your account yet — contact Hostylia support.
      </p>
    );
  }
  if (!isReady) return <SettingsSkeleton />;

  const busy = save.isPending;
  const field = (key: keyof OrgFields, inputProps?: Partial<Parameters<typeof Input>[0]>) => (
    <Input
      id={`org-${key}`}
      className="h-10 rounded-xl"
      disabled={busy}
      aria-invalid={!!shown[key]}
      value={v[key]}
      onChange={(e) => patch({ [key]: e.target.value } as Partial<OrgFields>)}
      {...inputProps}
    />
  );

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setIsSubmitted(true);
        if (parsed.success) save.mutate();
      }}
    >
      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="pb-3">
          <ModuleCardTitle
            icon={Landmark}
            title="Legal entity"
            description="Printed on GST invoices and receipts"
          />
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <SettingsField id="org-legal_name" label="Legal name" error={shown.legal_name}>
            {field("legal_name", { placeholder: "e.g. Hostylia Residency Pvt. Ltd." })}
          </SettingsField>
          <SettingsField
            id="org-gstin"
            label="GSTIN"
            error={shown.gstin}
            hint="15 characters. Leave empty if you're not GST-registered."
          >
            {field("gstin", {
              placeholder: "22AAAAA0000A1Z5",
              maxLength: 15,
              autoComplete: "off",
              className: "h-10 rounded-xl uppercase placeholder:normal-case",
            })}
          </SettingsField>
          <SettingsField id="org-billing_email" label="Billing email" error={shown.billing_email}>
            {field("billing_email", { type: "email", placeholder: "billing@yourhostel.com" })}
          </SettingsField>
          <SettingsField id="org-billing_phone" label="Billing phone" error={shown.billing_phone}>
            {field("billing_phone", {
              type: "tel",
              inputMode: "tel",
              placeholder: "+91 98765 43210",
            })}
          </SettingsField>
        </CardContent>
      </Card>

      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="pb-3">
          <ModuleCardTitle
            icon={MapPin}
            title="Registered address"
            description="The legal entity's registered office"
          />
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <SettingsField
            id="org-line1"
            label="Address line 1"
            error={shown.line1}
            className="md:col-span-2"
          >
            {field("line1", { placeholder: "Building, street" })}
          </SettingsField>
          <SettingsField
            id="org-line2"
            label="Address line 2 (optional)"
            error={shown.line2}
            className="md:col-span-2"
          >
            {field("line2", { placeholder: "Area, landmark" })}
          </SettingsField>
          <SettingsField id="org-city" label="City" error={shown.city}>
            {field("city")}
          </SettingsField>
          <SettingsField id="org-state" label="State" error={shown.state}>
            {field("state")}
          </SettingsField>
          <SettingsField id="org-postal_code" label="PIN code" error={shown.postal_code}>
            {field("postal_code", { inputMode: "numeric", maxLength: 6, placeholder: "324005" })}
          </SettingsField>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <SaveButton isSaving={busy} />
      </div>
    </form>
  );
}

const SUBSCRIPTION_PILL: Record<string, { label: string; icon: LucideIcon; className: string }> = {
  ACTIVE: { label: "Active", icon: CircleCheck, className: "bg-success/10 text-success" },
  TRIAL: { label: "Trial", icon: Hourglass, className: "bg-info/10 text-info" },
  PAST_DUE: { label: "Payment due", icon: AlertCircle, className: "bg-warning/10 text-warning" },
  PAUSED: { label: "Paused", icon: PauseCircle, className: "bg-muted text-muted-foreground" },
  CANCELLED: { label: "Cancelled", icon: Ban, className: "bg-destructive/10 text-destructive" },
};

function BillingTab({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);

  const subQ = useQuery({
    queryKey: ["my-subscription", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscriptions")
        .select(
          "id,status,starts_at,trial_ends_at,current_period_end,custom_price_paise,plans(name,price_paise,billing_interval)",
        )
        .eq("tenant_id", tenantId)
        .in("status", ["TRIAL", "ACTIVE", "PAST_DUE", "PAUSED", "CANCELLED"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your subscription.");
      return data;
    },
  });

  if (subQ.isLoading) return <SettingsSkeleton />;
  if (subQ.isError) {
    return (
      <SettingsLoadError
        message={getErrorMessage(subQ.error, "We couldn't load your subscription.")}
        isRetrying={subQ.isFetching}
        onRetry={() => void subQ.refetch()}
      />
    );
  }

  const sub = subQ.data;
  if (!sub) {
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        No subscription found for your organization.
      </p>
    );
  }

  const plan = sub.plans;
  const effectivePrice = sub.custom_price_paise ?? plan?.price_paise ?? null;
  const isTrial = sub.status === "TRIAL";
  const endDate = relevantEndDate(sub);
  const pill = SUBSCRIPTION_PILL[sub.status] ?? {
    label: sub.status,
    icon: Clock,
    className: "bg-muted text-muted-foreground",
  };
  const PillIcon = pill.icon;

  return (
    <Card className="rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <ModuleCardTitle
          icon={CreditCard}
          title={plan?.name ?? "Subscription plan"}
          description={
            effectivePrice != null && plan
              ? `${formatInr(effectivePrice)} per ${plan.billing_interval?.toLowerCase() ?? "period"}`
              : "Your Hostylia plan"
          }
        />
        <span
          className={cn(
            "inline-flex items-center gap-1 self-start whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium sm:self-auto",
            pill.className,
          )}
        >
          <PillIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {pill.label}
        </span>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-xl border border-border/80 p-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs text-muted-foreground">Started</p>
              <p className="text-sm font-semibold text-foreground">
                {sub.starts_at ? formatIstDate(sub.starts_at) : "—"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border/80 p-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs text-muted-foreground">
                {isTrial ? "Trial ends" : "Period ends"}
              </p>
              <p className="text-sm font-semibold text-foreground">
                {endDate ? formatIstDate(endDate) : "—"}
              </p>
            </div>
          </div>
        </div>

        {sub.status === "ACTIVE" ? (
          <div className="flex justify-end border-t border-border/60 pt-4">
            <Button
              variant="outline"
              onClick={() => setCancelOpen(true)}
              className="h-10 gap-2 rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Cancel subscription
            </Button>
          </div>
        ) : null}
      </CardContent>

      <CancelSubscriptionDialog
        open={cancelOpen}
        tenantId={tenantId}
        onClose={() => setCancelOpen(false)}
        onCancelled={() => {
          qc.invalidateQueries({ queryKey: ["my-subscription", tenantId] });
          // The dashboard plan-expiry banner (usePlanExpiry) caches for 5 min;
          // a cancelled plan must drop its "ends in N days" warning at once.
          qc.invalidateQueries({ queryKey: ["admin-dashboard-plan-expiry", tenantId] });
        }}
      />
    </Card>
  );
}

function CancelSubscriptionDialog({
  open,
  tenantId,
  onClose,
  onCancelled,
}: {
  open: boolean;
  tenantId: string;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const cancelFn = useServerFn(cancelMySubscription);

  const [reason, setReason] = useState<CancellationReason | "">("");
  const [reasonOther, setReasonOther] = useState("");
  const [continueInFuture, setContinueInFuture] = useState<"yes" | "no" | "">("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setReason("");
    setReasonOther("");
    setContinueInFuture("");
    setFeedback("");
    setError(null);
  }

  const cancel = useMutation({
    mutationFn: () => {
      const parsed = cancellationReasonSchema.safeParse(reason);
      if (!parsed.success) throw new Error("Please select a reason");
      if (reason === "OTHER" && !reasonOther.trim()) {
        throw new Error("Please describe your reason");
      }
      if (continueInFuture === "") throw new Error("Please answer the future-use question");
      return cancelFn({
        data: {
          tenant_id: tenantId,
          cancellation_reason: parsed.data,
          cancellation_reason_other: reasonOther.trim() || undefined,
          continue_in_future: continueInFuture === "yes",
          additional_feedback: feedback.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success("Subscription cancelled");
      reset();
      onCancelled();
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e, "Could not cancel the subscription")),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !cancel.isPending) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <XCircle className="h-5 w-5 text-destructive" aria-hidden="true" />
            Cancel subscription
          </DialogTitle>
          <DialogDescription>
            We're sorry to see you go. Your feedback helps us improve Hostylia.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">Why are you cancelling your subscription?</Label>
            <Select
              value={reason}
              onValueChange={(v) => {
                const r = cancellationReasonSchema.safeParse(v);
                if (r.success) setReason(r.data);
              }}
            >
              <SelectTrigger id="cancel-reason" className="rounded-xl">
                <SelectValue placeholder="Select a reason" />
              </SelectTrigger>
              <SelectContent>
                {cancellationReasonSchema.options.map((r) => (
                  <SelectItem key={r} value={r}>
                    {CANCELLATION_REASON_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {reason === "OTHER" ? (
              <Input
                aria-label="Your reason"
                placeholder="Tell us more"
                value={reasonOther}
                onChange={(e) => setReasonOther(e.target.value)}
                className="mt-2 rounded-xl"
              />
            ) : null}
          </div>

          <div className="space-y-2">
            <Label>Would you like to continue using Hostylia in the future?</Label>
            <RadioGroup
              value={continueInFuture}
              onValueChange={(v) => setContinueInFuture(v === "yes" ? "yes" : "no")}
              className="flex gap-4"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="yes" id="continue-yes" />
                <Label htmlFor="continue-yes" className="font-normal">
                  Yes
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="no" id="continue-no" />
                <Label htmlFor="continue-no" className="font-normal">
                  No
                </Label>
              </div>
            </RadioGroup>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cancel-feedback">Additional feedback (optional)</Label>
            <Textarea
              id="cancel-feedback"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={3}
              className="rounded-xl"
            />
          </div>

          {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => {
              reset();
              onClose();
            }}
          >
            Keep my plan
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {cancel.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Confirm cancellation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
