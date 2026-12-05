import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, UtensilsCrossed } from "lucide-react";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { SectionTitle, softCardClasses } from "@/components/student/ui";
import { sortMenus } from "@/components/student/mess/meals";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  localDateInTimezone,
  useMessMenusForDate,
  usePropertyTimezone,
  useStudentsInProperty,
} from "@/lib/ops";
import { useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";
import { EmptyMealSlot, PlannedMealCard } from "./MealSlotCard";
import { MenuFormSheet, type MenuFormMode } from "./MenuFormSheet";
import { MessDayHero } from "./MessDayHero";
import { MessDayStrip } from "./MessDayStrip";
import { MessKpiRow } from "./MessKpiRow";
import {
  MEAL_SLOTS,
  dayLabel,
  isMealSlot,
  useMessWeekCoverage,
  weekStartIso,
  type FeedbackRow,
  type MenuWithChildren,
} from "./mess-data";

/**
 * Mess menu planner (Warden, and Accountants granted `mess_menus`): pick a day
 * on the week strip, see its four meal slots, publish a menu into an empty slot
 * (bottom sheet on phones), edit / delete a published one (locked once rated),
 * record the headcount and read students' feedback. No visible page title —
 * the top bar shows it. RLS and the route's StaffModuleGuard are the boundary.
 */
export function WardenMessScreen() {
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const propQ = useMyStaffProperty(userId);
  const propertyId = propQ.data ?? null;
  const tzQ = usePropertyTimezone(propertyId);
  const today = localDateInTimezone(tzQ.data);
  const [date, setDate] = useState(today);
  // Keep the default day in step with the property's own timezone once it loads,
  // without ever overwriting a day the user picked.
  const dateTouchedRef = useRef(false);
  useEffect(() => {
    if (!dateTouchedRef.current) setDate(today);
  }, [today]);
  const pickDate = (next: string) => {
    dateTouchedRef.current = true;
    setDate(next);
  };

  const qc = useQueryClient();
  const menusQ = useMessMenusForDate(propertyId, date);
  const coverageQ = useMessWeekCoverage(propertyId, weekStartIso(date));
  const studentsQ = useStudentsInProperty(propertyId, { page: 0, pageSize: 1 });
  const activeStudentCount = studentsQ.data?.total ?? 0;

  const propertyQ = useQuery({
    queryKey: ["mess-property-tenant", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("tenant_id")
        .eq("id", propertyId)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const tenantId = propertyQ.data?.tenant_id ?? null;

  const menus = menusQ.data as MenuWithChildren[] | undefined;
  const menuIds = (menus ?? []).map((m) => m.id);
  const feedbackQ = useQuery({
    queryKey: ["mess-feedback-summary", propertyId, date, menuIds.join(",")],
    enabled: !!propertyId && !!menus,
    queryFn: async (): Promise<FeedbackRow[]> => {
      if (!menuIds.length) return [];
      const { data, error } = await supabase
        .from("mess_feedback")
        .select("mess_menu_id, rating, comment, created_at, student_id, students(full_name)")
        .in("mess_menu_id", menuIds);
      if (error) throw error;
      return (data ?? []) as unknown as FeedbackRow[];
    },
  });

  // New feedback can land while this screen is open (a student rating from their own
  // session). Scoped by property via the channel name + postgres_changes filter;
  // "mess-feedback-summary" (no suffix) refreshes every day this user has open.
  const feedbackChannelId = useId();
  useEffect(() => {
    if (!propertyId) return;
    const channel = supabase
      .channel(`mess-feedback-${propertyId}-${feedbackChannelId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "mess_feedback",
          filter: `property_id=eq.${propertyId}`,
        },
        () => qc.invalidateQueries({ queryKey: ["mess-feedback-summary"] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [propertyId, qc, feedbackChannelId]);

  // The form sheet remounts per open (key) so its fields always start fresh.
  const [form, setForm] = useState<{ key: number; mode: MenuFormMode } | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const takenMeals = new Set((menus ?? []).map((m) => m.meal));
  const nextFreeMeal = MEAL_SLOTS.find((m) => !takenMeals.has(m));
  const openCreate = (meal: (typeof MEAL_SLOTS)[number]) => {
    setForm({ key: Date.now(), mode: { kind: "create", date, meal, takenMeals } });
    setIsFormOpen(true);
  };
  const openEdit = (menu: MenuWithChildren) => {
    setForm({ key: Date.now(), mode: { kind: "edit", menu } });
    setIsFormOpen(true);
  };

  const isScopeLoading = role.isLoading || (!!userId && propQ.isLoading);
  if (isScopeLoading) {
    return (
      <WardenScreen title="Mess" width="wide">
        <div className="space-y-5" aria-busy="true" aria-label="Loading mess menus">
          <Skeleton className="h-36 rounded-3xl" />
          <Skeleton className="h-32 rounded-2xl" />
          <div className="grid gap-4 md:grid-cols-2">
            {MEAL_SLOTS.map((m) => (
              <Skeleton key={m} className="h-48 rounded-2xl" />
            ))}
          </div>
        </div>
      </WardenScreen>
    );
  }

  if (role.isError || propQ.isError) {
    return (
      <WardenScreen title="Mess" width="wide">
        <WardenErrorState
          title="Couldn't load your property"
          onRetry={() => {
            if (role.isError) void role.refetch();
            if (propQ.isError) void propQ.refetch();
          }}
          isRetrying={role.isFetching || propQ.isFetching}
        />
      </WardenScreen>
    );
  }

  if (!propertyId) {
    return (
      <WardenScreen title="Mess" width="wide">
        <div className={cn(softCardClasses, "flex flex-col items-center gap-2 p-8 text-center")}>
          <Building2 className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-foreground">
            No property is assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      </WardenScreen>
    );
  }

  const feedbackFor = (menuId: string) =>
    (feedbackQ.data ?? []).filter((f) => f.mess_menu_id === menuId);
  // Non-standard ("OTHER") menus have no fixed slot; list them after the four meals.
  const extraMenus = sortMenus((menus ?? []).filter((m) => !isMealSlot(m.meal)));

  const publishDisabled = !menus || !nextFreeMeal;
  const publishTitle =
    menus && !nextFreeMeal ? "Every meal is already planned for this day" : undefined;
  const onPublish = () => nextFreeMeal && openCreate(nextFreeMeal);

  return (
    <WardenScreen title="Mess" width="wide">
      {/* lg+ only (both blocks sit before the phone markup, so phone spacing is untouched):
          the reference header actions row and KPI tiles that replace the day hero. */}
      <div className="hidden flex-wrap items-center gap-2 sm:gap-3 lg:flex lg:justify-end">
        <Button
          type="button"
          className="h-10 gap-2 rounded-xl px-4 font-semibold"
          disabled={publishDisabled}
          title={publishTitle}
          onClick={onPublish}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Publish menu
        </Button>
      </div>
      <MessKpiRow
        date={date}
        today={today}
        menus={menus}
        menusState={{
          isLoading: menusQ.isLoading,
          isError: menusQ.isError,
          onRetry: () => void menusQ.refetch(),
        }}
        coverage={coverageQ.data}
        coverageState={{
          isLoading: coverageQ.isLoading,
          isError: coverageQ.isError,
          onRetry: () => void coverageQ.refetch(),
        }}
        feedback={feedbackQ.data}
        feedbackState={{
          isLoading: feedbackQ.isLoading,
          isError: feedbackQ.isError,
          onRetry: () => void feedbackQ.refetch(),
        }}
      />

      <div className="grid gap-4 sm:gap-5">
        <MessDayHero
          date={date}
          today={today}
          menus={menus}
          isLoading={menusQ.isLoading}
          isError={menusQ.isError}
          className="lg:hidden"
        />
        <MessDayStrip
          value={date}
          today={today}
          onChange={pickDate}
          coverage={coverageQ.isError ? undefined : coverageQ.data}
        />
      </div>

      {/* One meal plan on every size (its cards hold edit / headcount state); lg+ restyles the
          section as a reference Card with a ModuleCardTitle header — Publish moves to the
          header actions row above. */}
      <section
        aria-labelledby="mess-plan-heading"
        className="space-y-3 lg:space-y-5 lg:rounded-2xl lg:border lg:border-border/80 lg:bg-card lg:p-6 lg:shadow-card-ambient"
      >
        <div className="flex items-center justify-between gap-3 lg:hidden">
          <SectionTitle id="mess-plan-heading" title="Meal plan" />
          <Button
            type="button"
            className="h-10 shrink-0 rounded-xl"
            disabled={publishDisabled}
            title={publishTitle}
            onClick={onPublish}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Publish menu
          </Button>
        </div>
        <div className="hidden lg:block">
          <ModuleCardTitle
            icon={UtensilsCrossed}
            title="Meal plan"
            count={menus ? menus.length : null}
            description={`${dayLabel(date, today)} · publish, edit and track each meal`}
          />
        </div>

        {menusQ.isLoading ? (
          <div
            className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4"
            aria-busy="true"
            aria-label="Loading meals"
          >
            {MEAL_SLOTS.map((m) => (
              <Skeleton key={m} className="h-48 rounded-2xl" />
            ))}
          </div>
        ) : menusQ.isError || !menus ? (
          <WardenErrorState
            title="Couldn't load this day's menus"
            onRetry={() => void menusQ.refetch()}
            isRetrying={menusQ.isFetching}
            className="lg:border-0 lg:shadow-none"
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
            {MEAL_SLOTS.map((meal) => {
              const menu = menus.find((m) => m.meal === meal);
              return menu ? (
                <PlannedMealCard
                  key={menu.id}
                  menu={menu}
                  feedback={feedbackFor(menu.id)}
                  isFeedbackLoading={feedbackQ.isLoading}
                  isFeedbackError={feedbackQ.isError}
                  onRetryFeedback={() => void feedbackQ.refetch()}
                  onEdit={() => openEdit(menu)}
                  tenantId={tenantId}
                  propertyId={propertyId}
                  userId={userId}
                  activeStudentCount={activeStudentCount}
                />
              ) : (
                <EmptyMealSlot key={meal} meal={meal} onAdd={() => openCreate(meal)} />
              );
            })}
            {extraMenus.map((menu) => (
              <PlannedMealCard
                key={menu.id}
                menu={menu}
                feedback={feedbackFor(menu.id)}
                isFeedbackLoading={feedbackQ.isLoading}
                isFeedbackError={feedbackQ.isError}
                onRetryFeedback={() => void feedbackQ.refetch()}
                onEdit={() => openEdit(menu)}
                tenantId={tenantId}
                propertyId={propertyId}
                userId={userId}
                activeStudentCount={activeStudentCount}
              />
            ))}
          </div>
        )}
      </section>

      {form ? (
        <MenuFormSheet
          key={form.key}
          open={isFormOpen}
          onOpenChange={setIsFormOpen}
          mode={form.mode}
          tenantId={tenantId}
          propertyId={propertyId}
        />
      ) : null}
    </WardenScreen>
  );
}
