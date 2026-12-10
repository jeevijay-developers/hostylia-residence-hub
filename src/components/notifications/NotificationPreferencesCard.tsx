import { useId } from "react";
import {
  BadgeIndianRupee,
  Bell,
  BellRing,
  Clock,
  DoorOpen,
  Loader2,
  Lock,
  Megaphone,
  MessageSquareWarning,
  MessagesSquare,
  RotateCw,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  notificationPreferencesErrorMessage,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from "@/lib/notification-preferences";
import { cn } from "@/lib/utils";
import { PUSH_CATEGORIES, type PushCategory } from "@/schemas/notification-preferences";

const CATEGORY_META: Record<
  PushCategory,
  { label: string; description: string; icon: LucideIcon }
> = {
  gate: {
    label: "Gate",
    description: "Gate pass requests and decisions, late returns, visitors",
    icon: DoorOpen,
  },
  fees: {
    label: "Fees and payments",
    description: "Fee reminders, receipts and refunds",
    icon: BadgeIndianRupee,
  },
  complaints: {
    label: "Complaints",
    description: "New complaints, replies and resolutions",
    icon: MessageSquareWarning,
  },
  notices: { label: "Notices", description: "Hostel announcements", icon: Megaphone },
  chat: {
    label: "Chat",
    description: "Messages between parents and wardens",
    icon: MessagesSquare,
  },
  general: {
    label: "General",
    description: "KYC, leave, move-out and account updates",
    icon: Bell,
  },
};

export interface NotificationPreferencesCardProps {
  className?: string;
}

/**
 * "Notifications" settings card for every signed-in role's profile page (D-ADMIN-GATE, contract B23).
 * The same settings, with the same meaning, live on the mobile Notifications screen.
 *
 * - Hostel Admins: two opt-ins, "every gate pass request" and "every late return". Without them an
 *   admin is still told when no warden can act, and when a pass waits too long (escalation).
 * - Everyone: phone push per category. Muting stops the push only; the bell always shows everything.
 *   Safety alerts (a child's out / in / late, an overdue return, an escalated gate pass) are always
 *   pushed and are shown locked.
 *
 * Each switch saves on change (no optimistic update; the server's answer is shown). Hidden until the
 * backend item is deployed, and for Super Admins (no tenant notifications).
 */
export function NotificationPreferencesCard({ className }: NotificationPreferencesCardProps) {
  const titleId = useId();
  const q = useNotificationPreferences();
  const update = useUpdateNotificationPreferences(q.userId, q.tenantId);

  if (q.role === "SUPER_ADMIN") return null;
  if (q.data?.status === "unavailable") return null;

  const cardClass = cn("rounded-2xl border-border/80 py-0 shadow-card-ambient", className);

  if (q.isLoading || (!q.data && !q.isError)) {
    return (
      <Card className={cardClass} aria-busy="true" aria-labelledby={titleId}>
        <CardHeader className="px-5 pt-5">
          <CardTitle id={titleId} className="text-sm font-semibold">
            Notifications
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-5 pb-5">
          <span className="sr-only" role="status">
            Loading notification settings…
          </span>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-lg" />
          ))}
        </CardContent>
      </Card>
    );
  }

  if (q.isError || !q.data) {
    return (
      <Card className={cardClass} aria-labelledby={titleId}>
        <CardHeader className="px-5 pt-5">
          <CardTitle id={titleId} className="text-sm font-semibold">
            Notifications
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-5 pb-5">
          <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            Couldn't load your notification settings.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void q.refetch()}
            disabled={q.isFetching}
          >
            <RotateCw
              className={cn("h-4 w-4", q.isFetching && "animate-spin")}
              aria-hidden="true"
            />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const prefs = q.data.preferences;
  const muted = new Set(prefs.push_muted_categories);
  const isSaving = update.isPending;

  function save(input: Parameters<typeof update.mutate>[0], successText: string) {
    update.mutate(input, {
      onSuccess: () => toast.success(successText),
      onError: (error) => toast.error(notificationPreferencesErrorMessage(error)),
    });
  }

  function onTogglePush(category: PushCategory, isOn: boolean) {
    const next = new Set(muted);
    if (isOn) next.delete(category);
    else next.add(category);
    save(
      { pushMutedCategories: PUSH_CATEGORIES.filter((c) => next.has(c)) },
      isOn
        ? `${CATEGORY_META[category].label} alerts will reach your phone`
        : `${CATEGORY_META[category].label} alerts muted on your phone`,
    );
  }

  return (
    <Card className={cardClass} aria-labelledby={titleId}>
      <CardHeader className="flex-row items-start gap-2.5 space-y-0 px-5 pt-5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <BellRing className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <CardTitle id={titleId} className="text-sm font-semibold">
            Notifications
          </CardTitle>
          <CardDescription className="mt-0.5 text-xs">
            The bell always shows every alert. These settings choose extra gate alerts and what
            reaches your phone through the Hostylia app.
          </CardDescription>
        </div>
        {isSaving ? (
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-muted-foreground"
            aria-label="Saving"
          />
        ) : null}
      </CardHeader>

      <CardContent className="space-y-5 px-5 pb-5">
        {prefs.can_opt_in_gate_alerts ? (
          <section aria-labelledby={`${titleId}-gate`} className="space-y-2">
            <h3
              id={`${titleId}-gate`}
              className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Gate alerts
            </h3>
            <p className="text-xs text-muted-foreground">
              Wardens handle gate passes and late returns. You are told automatically when no warden
              can act for a property, and when a gate pass waits past the wait limit (
              {prefs.gate_escalation_default_minutes} minutes unless the property sets its own;
              sooner when the student is about to leave). Turn these on to hear about every one as
              well.
            </p>
            <div className="divide-y divide-border/50 rounded-xl border border-border/70">
              <PreferenceSwitchRow
                id={`${titleId}-gp-all`}
                icon={DoorOpen}
                label="Every gate pass request"
                description="Also tell me when a warden can approve it"
                checked={prefs.gate_pass_requests_all}
                disabled={isSaving}
                onCheckedChange={(v) =>
                  save(
                    { gatePassRequestsAll: v },
                    v
                      ? "You will be told about every gate pass request"
                      : "Gate pass requests: wardens only",
                  )
                }
              />
              <PreferenceSwitchRow
                id={`${titleId}-late-all`}
                icon={Clock}
                label="Every late return"
                description="Also tell me when a warden covers the property"
                checked={prefs.late_returns_all}
                disabled={isSaving}
                onCheckedChange={(v) =>
                  save(
                    { lateReturnsAll: v },
                    v ? "You will be told about every late return" : "Late returns: wardens only",
                  )
                }
              />
            </div>
          </section>
        ) : null}

        <section aria-labelledby={`${titleId}-push`} className="space-y-2">
          <h3
            id={`${titleId}-push`}
            className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Phone alerts
          </h3>
          <div className="divide-y divide-border/50 rounded-xl border border-border/70">
            {PUSH_CATEGORIES.map((category) => {
              const meta = CATEGORY_META[category];
              return (
                <PreferenceSwitchRow
                  key={category}
                  id={`${titleId}-push-${category}`}
                  icon={meta.icon}
                  label={meta.label}
                  description={meta.description}
                  checked={!muted.has(category)}
                  disabled={isSaving}
                  onCheckedChange={(v) => onTogglePush(category, v)}
                />
              );
            })}
            <div className="flex items-start gap-3 px-3 py-3">
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
                  Safety alerts
                  <Badge variant="secondary" className="gap-1 rounded-full px-2 py-0 text-[10px]">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Always on
                  </Badge>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  A child leaving, returning or returning late, overdue returns and escalated gate
                  passes always reach your phone, even when Gate is off.
                </p>
              </div>
            </div>
          </div>
        </section>
      </CardContent>
    </Card>
  );
}

function PreferenceSwitchRow({
  id,
  icon: Icon,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  icon: LucideIcon;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </Label>
        <p id={`${id}-desc`} className="mt-0.5 text-xs text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-desc`}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
