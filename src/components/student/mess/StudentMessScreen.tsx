import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  CalendarX,
  History,
  MessageSquareWarning,
  Utensils,
} from "lucide-react";

import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { QuickActionGrid, QuickActionTile } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { useKycComplete } from "@/lib/kyc";
import { cn } from "@/lib/utils";
import { MealFeedbackCard, type MessStudent } from "./MealFeedbackCard";
import { MealTimingsCard } from "./MealTimingsCard";
import { MenuSheet } from "./MenuSheet";
import { MessHero } from "./MessHero";
import { RatingAside } from "./RatingAside";
import { TodaysMenuCard } from "./TodaysMenuCard";
import { WeeklyHighlightCard } from "./WeeklyHighlightCard";
import {
  HISTORY_DAYS,
  useMenuHistory,
  useMyMessFeedback,
  usePropertyClock,
  useTodayMenus,
  useWeekMenus,
} from "./queries";
import { addDaysIso, menuTitle, scheduleToday, sortMenus } from "./meals";

export interface StudentMessScreenProps {
  student: MessStudent;
  canWrite: boolean;
  canViewComplaints: boolean;
}

/**
 * Student Mess screen: hero (today's meal count + served/next), quick actions,
 * Today's Menu, Meal Timings + This Week's Highlight, and food feedback. "Today"
 * and served/upcoming are computed in the property's timezone. All reads are
 * RLS-scoped (published menus of the student's own property; own feedback only).
 */
export function StudentMessScreen({
  student,
  canWrite,
  canViewComplaints,
}: StudentMessScreenProps) {
  const clock = usePropertyClock(student.property_id);
  const { today, nowMinutes } = clock;
  // Wait for the timezone (like the Home tile) so a non-IST property never
  // briefly queries another day's menus.
  const menusQ = useTodayMenus(student.property_id, today, !clock.isLoading);
  const feedbackQ = useMyMessFeedback(student.id);
  const weekQ = useWeekMenus(student.property_id, today, !clock.isLoading);
  const kyc = useKycComplete(student.id);

  const [isWeekOpen, setIsWeekOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const historyQ = useMenuHistory(student.property_id, today, isHistoryOpen && !clock.isLoading);

  const todayRef = useRef<HTMLElement>(null);
  const feedbackRef = useRef<HTMLElement>(null);

  const schedule = useMemo(
    () => scheduleToday(menusQ.data ?? [], nowMinutes),
    [menusQ.data, nowMinutes],
  );
  const ratings = useMemo(
    () => new Map((feedbackQ.data ?? []).map((f) => [f.mess_menu_id, f.rating])),
    [feedbackQ.data],
  );

  const weekMenus = useMemo(() => sortMenus(weekQ.data ?? []), [weekQ.data]);
  const sheetWeek = useMemo(
    () => weekMenus.filter((m) => m.menu_date <= addDaysIso(today, 6)),
    [weekMenus, today],
  );
  // Next titled menu in the coming 7 days (tomorrow..today+7): the "special" to highlight.
  const highlight = useMemo(
    () => weekMenus.find((m) => m.menu_date > today && menuTitle(m) !== null) ?? null,
    [weekMenus, today],
  );
  const historyMenus = useMemo(
    // Newest day first; meals within a day stay in serving order (sort is stable).
    () => sortMenus(historyQ.data ?? []).sort((a, b) => b.menu_date.localeCompare(a.menu_date)),
    [historyQ.data],
  );

  const menusLoading = clock.isLoading || menusQ.isLoading;
  const menusError = !menusLoading && menusQ.isError;
  const retryMenus = () => void menusQ.refetch();

  const scrollTo = (el: HTMLElement | null) => {
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.focus({ preventScroll: true });
  };

  return (
    // Desktop (`lg`): hero, actions, timings and the weekly highlight in the
    // side column; today's menu and meal feedback in the main column. Phones
    // keep hero, actions, today's menu, timings/highlight, feedback via `order-*`.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses, "gap-4 sm:gap-5")}>
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">Mess</h1>

      <div className={parentColumnClasses.side}>
        <div className="order-1 lg:order-none">
          <MessHero schedule={schedule} isLoading={menusLoading} isError={menusError} />
        </div>

        <QuickActionGrid label="Mess actions" className="order-2 lg:order-none">
          <QuickActionTile
            icon={Utensils}
            label="Today's Menu"
            isActive
            onClick={() => scrollTo(todayRef.current)}
          />
          <QuickActionTile
            icon={CalendarDays}
            label="Weekly Menu"
            onClick={() => setIsWeekOpen(true)}
          />
          <QuickActionTile
            icon={History}
            label="Meal History"
            onClick={() => setIsHistoryOpen(true)}
          />
          <QuickActionTile
            icon={MessageSquareWarning}
            label="Food Feedback"
            onClick={() => scrollTo(feedbackRef.current)}
          />
        </QuickActionGrid>

        {/* Two columns only from md: at sm the highlight's text column (beside the
          thali artwork) gets too narrow. Back to one column in the lg side column. */}
        <div
          className={cn(
            "order-4 grid gap-4 sm:gap-5 lg:order-none",
            highlight && "md:grid-cols-2 lg:grid-cols-1",
          )}
        >
          <MealTimingsCard
            schedule={schedule}
            isLoading={menusLoading}
            isError={menusError}
            onRetry={retryMenus}
          />
          {highlight ? <WeeklyHighlightCard menu={highlight} /> : null}
        </div>
      </div>

      <div className={parentColumnClasses.main}>
        <div className="order-3 lg:order-none">
          <TodaysMenuCard
            ref={todayRef}
            schedule={schedule}
            isLoading={menusLoading}
            isError={menusError}
            onRetry={retryMenus}
            ratings={ratings}
          />
        </div>

        <div className="order-5 lg:order-none">
          <MealFeedbackCard
            ref={feedbackRef}
            student={student}
            schedule={schedule}
            nowMinutes={nowMinutes}
            ratings={ratings}
            isLoading={menusLoading || feedbackQ.isLoading}
            isError={menusError || feedbackQ.isError}
            onRetry={() => {
              if (menusQ.isError) void menusQ.refetch();
              if (feedbackQ.isError) void feedbackQ.refetch();
            }}
            canWrite={canWrite}
            canViewComplaints={canViewComplaints}
            kycComplete={kyc.complete}
            isKycLoading={kyc.isLoading}
          />
        </div>
      </div>

      <MenuSheet
        open={isWeekOpen}
        onOpenChange={setIsWeekOpen}
        title="Weekly Menu"
        description="Published menus for today and the next 6 days."
        menus={sheetWeek}
        today={today}
        isLoading={clock.isLoading || weekQ.isLoading}
        isError={weekQ.isError}
        onRetry={() => void weekQ.refetch()}
        emptyIcon={CalendarX}
        emptyText="No menus published for the coming week yet."
      />

      <MenuSheet
        open={isHistoryOpen}
        onOpenChange={setIsHistoryOpen}
        title="Meal History"
        description={`Menus from the last ${HISTORY_DAYS} days, with your ratings.`}
        menus={historyMenus}
        today={today}
        isLoading={clock.isLoading || historyQ.isLoading}
        isError={historyQ.isError}
        onRetry={() => void historyQ.refetch()}
        emptyIcon={History}
        emptyText={`No menus were published in the last ${HISTORY_DAYS} days.`}
        notice={
          feedbackQ.isError ? (
            <p
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
            >
              <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
              Your ratings couldn&apos;t be loaded.
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-10 px-1"
                onClick={() => void feedbackQ.refetch()}
              >
                Try again
              </Button>
            </p>
          ) : null
        }
        renderAside={(m) => (
          <RatingAside
            rating={ratings.get(m.id)}
            isLoading={feedbackQ.isLoading}
            isError={feedbackQ.isError}
          />
        )}
      />
    </div>
  );
}
