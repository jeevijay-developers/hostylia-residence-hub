import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CircleCheck,
  Clock,
  FilePen,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCw,
  Star,
  Trash2,
  Users,
} from "lucide-react";

import { IconTile, TonePill, softCardClasses } from "@/components/student/ui";
import { mealPresentation, menuItemNames } from "@/components/student/mess/meals";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { formatServeTime } from "@/lib/ops";
import { humanize } from "@/lib/property-finance";
import { cn, getErrorMessage } from "@/lib/utils";
import { MenuFeedbackSheet } from "./MenuFeedbackSheet";
import {
  LOCKED_BY_FEEDBACK_MESSAGE,
  averageRating,
  type FeedbackRow,
  type MenuWithChildren,
} from "./mess-data";

/* ------------------------------------------------------------- empty slot */

/** A meal with no menu on the selected day: a dashed card with an "Add" action. */
export function EmptyMealSlot({ meal, onAdd }: { meal: string; onAdd: () => void }) {
  const p = mealPresentation(meal);
  return (
    <article className="flex items-center gap-3 rounded-2xl border border-dashed border-border bg-card/50 p-4 lg:rounded-xl">
      <IconTile icon={p.icon} tone="muted" />
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-base font-bold text-foreground">{p.label}</h3>
        <p className="text-sm text-muted-foreground">Not planned yet</p>
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-10 shrink-0 rounded-xl"
        onClick={onAdd}
        aria-label={`Add ${p.label} menu`}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add
      </Button>
    </article>
  );
}

/* ------------------------------------------------------------ planned card */

export interface PlannedMealCardProps {
  menu: MenuWithChildren;
  feedback: ReadonlyArray<FeedbackRow>;
  isFeedbackLoading: boolean;
  isFeedbackError: boolean;
  onRetryFeedback: () => void;
  onEdit: () => void;
  tenantId: string | null;
  propertyId: string | null;
  userId: string | null;
  activeStudentCount: number;
}

/**
 * One published meal: items, serve time, feedback summary, the day's
 * headcount (expected / served / skipped) with an inline editor, and Edit /
 * Delete. Editing is locked once students have rated the menu (also enforced by
 * DB triggers), so their feedback always matches what was served.
 */
export function PlannedMealCard({
  menu,
  feedback,
  isFeedbackLoading,
  isFeedbackError,
  onRetryFeedback,
  onEdit,
  tenantId,
  propertyId,
  userId,
  activeStudentCount,
}: PlannedMealCardProps) {
  const qc = useQueryClient();
  const p = mealPresentation(menu.meal);
  const items = menuItemNames(menu);
  const headcount = menu.mess_headcounts?.[0];
  const avg = averageRating(feedback);
  const isLocked = feedback.length > 0;
  const isPublished = menu.status === "PUBLISHED";

  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isHeadcountOpen, setIsHeadcountOpen] = useState(false);

  const deleteMut = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("mess_menus").delete().eq("id", menu.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Menu deleted");
      setIsDeleteOpen(false);
      qc.invalidateQueries({ queryKey: ["mess-menus"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not delete menu")),
  });

  const expected = headcount?.expected_count ?? activeStudentCount;
  const served = headcount?.actual_count ?? null;
  const skipped =
    headcount?.actual_count != null
      ? Math.max(0, (headcount.expected_count ?? 0) - headcount.actual_count)
      : null;

  return (
    // lg+: an inner tile of the Meal plan Card (rounded-xl, no second shadow).
    <article
      className={cn(softCardClasses, "flex flex-col gap-3 p-4", "lg:rounded-xl lg:shadow-none")}
    >
      <header className="flex items-start gap-3">
        <IconTile icon={p.icon} tone={p.tone} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-display text-base font-bold text-foreground">{p.label}</h3>
            {isPublished ? (
              <TonePill tone="success" icon={CircleCheck}>
                Published
              </TonePill>
            ) : (
              <TonePill tone="muted" icon={FilePen}>
                {humanize(menu.status)}
              </TonePill>
            )}
          </div>
          {menu.title ? (
            <p className="truncate text-sm font-medium text-muted-foreground">{menu.title}</p>
          ) : null}
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {menu.serve_time ? (
              <time dateTime={menu.serve_time.slice(0, 5)}>{formatServeTime(menu.serve_time)}</time>
            ) : (
              "Time not set"
            )}
          </p>
        </div>
      </header>

      {items.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${p.label} items`}>
          {items.map((item, i) => (
            <li
              key={`${item}-${i}`}
              className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground"
            >
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No items listed</p>
      )}

      {isLocked ? (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <Lock className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {LOCKED_BY_FEEDBACK_MESSAGE}
        </p>
      ) : null}

      <dl className="grid grid-cols-3 gap-2 rounded-xl bg-muted/50 p-2 text-center">
        <HeadcountStat label="Expected" value={expected} />
        <HeadcountStat label="Served" value={served} />
        <HeadcountStat label="Skipped" value={skipped} />
      </dl>

      {isHeadcountOpen ? (
        <HeadcountEditor
          menuId={menu.id}
          headcountId={headcount?.id ?? null}
          tenantId={tenantId}
          propertyId={propertyId}
          userId={userId}
          defaultExpected={expected}
          defaultActual={headcount?.actual_count ?? undefined}
          onClose={() => setIsHeadcountOpen(false)}
        />
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <FeedbackButton
          avg={avg}
          count={feedback.length}
          isLoading={isFeedbackLoading}
          isError={isFeedbackError}
          onOpen={() => setIsFeedbackOpen(true)}
          onRetry={onRetryFeedback}
        />
        {!isHeadcountOpen ? (
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl"
            onClick={() => setIsHeadcountOpen(true)}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            Headcount
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-xl"
            onClick={onEdit}
            disabled={isLocked}
            aria-label={`Edit ${p.label} menu`}
            title={isLocked ? LOCKED_BY_FEEDBACK_MESSAGE : `Edit ${p.label} menu`}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setIsDeleteOpen(true)}
            aria-label={`Delete ${p.label} menu`}
            title={`Delete ${p.label} menu`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <MenuFeedbackSheet
        open={isFeedbackOpen}
        onOpenChange={setIsFeedbackOpen}
        menu={menu}
        feedback={feedback}
        isLoading={isFeedbackLoading}
        isError={isFeedbackError}
        onRetry={onRetryFeedback}
      />

      <AlertDialog
        open={isDeleteOpen}
        onOpenChange={(v) => !deleteMut.isPending && setIsDeleteOpen(v)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the {p.label.toLowerCase()} menu?</AlertDialogTitle>
            <AlertDialogDescription>
              This also removes its items, headcount and feedback. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMut.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleteMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                deleteMut.mutate();
              }}
            >
              {deleteMut.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}

function HeadcountStat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="min-w-0 rounded-lg px-1 py-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-display text-lg font-bold tabular-nums",
          value == null ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {value == null ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Not recorded</span>
          </>
        ) : (
          value.toLocaleString("en-IN")
        )}
      </dd>
    </div>
  );
}

function FeedbackButton({
  avg,
  count,
  isLoading,
  isError,
  onOpen,
  onRetry,
}: {
  avg: string | null;
  count: number;
  isLoading: boolean;
  isError: boolean;
  onOpen: () => void;
  onRetry: () => void;
}) {
  if (isLoading) {
    return (
      <Button type="button" variant="outline" className="h-10 rounded-xl" disabled>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Feedback
      </Button>
    );
  }
  if (isError) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-10 rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={onRetry}
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Retry feedback
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      className="h-10 rounded-xl"
      onClick={onOpen}
      aria-label={
        avg ? `Feedback: average ${avg} out of 5 from ${count} ratings` : "Feedback: no ratings yet"
      }
    >
      <Star
        className={cn("h-4 w-4", avg ? "text-warning" : "text-muted-foreground")}
        aria-hidden="true"
      />
      {avg ? (
        <span className="tabular-nums">
          {avg} <span className="text-muted-foreground">({count.toLocaleString("en-IN")})</span>
        </span>
      ) : (
        "No ratings"
      )}
    </Button>
  );
}

/* -------------------------------------------------------- headcount editor */

function HeadcountEditor({
  menuId,
  headcountId,
  tenantId,
  propertyId,
  userId,
  defaultExpected,
  defaultActual,
  onClose,
}: {
  menuId: string;
  headcountId: string | null;
  tenantId: string | null;
  propertyId: string | null;
  userId: string | null;
  defaultExpected: number;
  defaultActual: number | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const id = useId();
  const [expected, setExpected] = useState(String(defaultExpected));
  const [served, setServed] = useState(defaultActual != null ? String(defaultActual) : "");

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!tenantId || !propertyId) throw new Error("No property scope found");
      const expectedCount = Math.max(0, parseInt(expected, 10) || 0);
      const actualCount = served.trim() === "" ? null : Math.max(0, parseInt(served, 10) || 0);
      if (headcountId) {
        const { error } = await supabase
          .from("mess_headcounts")
          .update({
            expected_count: expectedCount,
            actual_count: actualCount,
            recorded_by: userId,
            recorded_at: new Date().toISOString(),
          })
          .eq("id", headcountId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("mess_headcounts").insert({
          tenant_id: tenantId,
          property_id: propertyId,
          mess_menu_id: menuId,
          expected_count: expectedCount,
          actual_count: actualCount,
          recorded_by: userId,
          recorded_at: new Date().toISOString(),
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Headcount saved");
      qc.invalidateQueries({ queryKey: ["mess-menus"] });
      onClose();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not save headcount")),
  });

  return (
    <form
      className="space-y-3 rounded-xl border border-border/70 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        saveMut.mutate();
      }}
    >
      <p className="text-sm font-medium text-foreground">Record headcount</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-expected`}>Expected</Label>
          <Input
            id={`${id}-expected`}
            type="number"
            inputMode="numeric"
            min={0}
            className="h-10 rounded-xl"
            value={expected}
            onChange={(e) => setExpected(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-served`}>Served</Label>
          <Input
            id={`${id}-served`}
            type="number"
            inputMode="numeric"
            min={0}
            placeholder="Not yet"
            className="h-10 rounded-xl"
            value={served}
            onChange={(e) => setServed(e.target.value)}
          />
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-10 flex-1 rounded-xl"
          disabled={saveMut.isPending}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button type="submit" className="h-10 flex-1 rounded-xl" disabled={saveMut.isPending}>
          {saveMut.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : null}
          Save
        </Button>
      </div>
    </form>
  );
}
