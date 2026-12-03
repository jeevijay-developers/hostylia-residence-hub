import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, Clock, Loader2, Save, Send, Tag } from "lucide-react";

import { IconTile } from "@/components/student/ui";
import { formatMenuDate, mealPresentation } from "@/components/student/mess/meals";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { supabase } from "@/integrations/supabase/client";
import { cn, getErrorMessage } from "@/lib/utils";
import { messMenuFormSchema } from "@/schemas/mess";
import {
  DUPLICATE_MENU_MESSAGE,
  MEAL_SLOTS,
  itemsToText,
  parseItems,
  toMealValue,
  type MealValue,
  type MenuWithChildren,
} from "./mess-data";

export type MenuFormMode =
  | {
      kind: "create";
      /** The day being planned (fixed for a new menu). */
      date: string;
      meal: MealValue;
      /** Meals already published on `date` — offered as disabled. */
      takenMeals: ReadonlySet<string>;
    }
  | { kind: "edit"; menu: MenuWithChildren };

export interface MenuFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: MenuFormMode;
  tenantId: string | null;
  propertyId: string | null;
}

type FieldErrors = Partial<Record<"meal" | "title" | "menuDate" | "items" | "serveTime", string>>;

const FIX_FIELDS = "Please fix the highlighted fields";

/**
 * Publish a new menu for a meal, or edit an existing one — a bottom sheet on
 * phones and a side sheet on larger screens. Mount it fresh (via `key`) on every
 * open so the fields start from the menu / defaults. Writes are the same
 * RLS-scoped inserts / updates the old inline form and Edit dialog used.
 */
export function MenuFormSheet({
  open,
  onOpenChange,
  mode,
  tenantId,
  propertyId,
}: MenuFormSheetProps) {
  const isMobile = useIsMobile();
  const qc = useQueryClient();
  const formId = useId();
  const isEdit = mode.kind === "edit";
  const editMenu = mode.kind === "edit" ? mode.menu : null;

  const [meal, setMeal] = useState<MealValue>(
    editMenu ? toMealValue(editMenu.meal) : mode.kind === "create" ? mode.meal : "BREAKFAST",
  );
  const [menuDate, setMenuDate] = useState(
    editMenu ? editMenu.menu_date : mode.kind === "create" ? mode.date : "",
  );
  const [title, setTitle] = useState(editMenu?.title ?? "");
  const [serveTime, setServeTime] = useState(editMenu?.serve_time?.slice(0, 5) ?? "");
  const [items, setItems] = useState(() => itemsToText(editMenu?.mess_menu_items));
  const [errors, setErrors] = useState<FieldErrors>({});

  const mealOptions: MealValue[] = meal === "OTHER" ? [...MEAL_SLOTS, "OTHER"] : [...MEAL_SLOTS];
  const takenMeals = mode.kind === "create" ? mode.takenMeals : new Set<string>();
  const itemCount = parseItems(items).length;

  function validate() {
    const parsed = messMenuFormSchema.safeParse({ meal, title, menuDate, items, serveTime });
    if (!parsed.success) {
      const fieldErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]) as keyof FieldErrors;
        fieldErrors[key] ??= issue.message;
      }
      setErrors(fieldErrors);
      throw new Error(FIX_FIELDS);
    }
    setErrors({});
    return parsed.data;
  }

  const saveMut = useMutation({
    /** Resolves "partial" when a new menu was created but its items could not be saved. */
    mutationFn: async (): Promise<"saved" | "partial"> => {
      const d = validate();
      if (editMenu) {
        const { error: updErr } = await supabase
          .from("mess_menus")
          .update({
            meal: d.meal,
            title: d.title || null,
            menu_date: d.menuDate,
            serve_time: d.serveTime || null,
          })
          .eq("id", editMenu.id);
        if (updErr) throw updErr;
        const { error: delErr } = await supabase
          .from("mess_menu_items")
          .delete()
          .eq("mess_menu_id", editMenu.id);
        if (delErr) throw delErr;
        const rows = parseItems(d.items).map((name, i) => ({
          tenant_id: editMenu.tenant_id,
          property_id: editMenu.property_id,
          mess_menu_id: editMenu.id,
          item_name: name,
          display_order: i,
        }));
        if (rows.length) {
          const { error: insErr } = await supabase.from("mess_menu_items").insert(rows);
          if (insErr) throw insErr;
        }
        return "saved";
      }

      if (!propertyId || !tenantId) throw new Error("No property scope found");
      const { data: menu, error } = await supabase
        .from("mess_menus")
        .insert({
          tenant_id: tenantId,
          property_id: propertyId,
          menu_date: d.menuDate,
          meal: d.meal,
          title: d.title || null,
          serve_time: d.serveTime || null,
          status: "PUBLISHED",
          published_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (error) throw error;
      const rows = parseItems(d.items).map((name, i) => ({
        tenant_id: tenantId,
        property_id: propertyId,
        mess_menu_id: menu.id,
        item_name: name,
        display_order: i,
      }));
      if (rows.length) {
        const { error: itemsErr } = await supabase.from("mess_menu_items").insert(rows);
        // The menu row exists now, so retrying "Publish" here would only hit the unique
        // (property, date, meal) constraint. Report a partial save and close the sheet so the
        // warden goes straight to the new menu card's Edit button.
        if (itemsErr) return "partial";
      }
      return "saved";
    },
    onSuccess: (result) => {
      if (result === "partial") {
        toast.warning("The menu was published, but its items couldn't be saved.", {
          description: "Use the Edit (pencil) button on its card to add them.",
        });
      } else {
        toast.success(isEdit ? "Menu updated" : "Menu published");
      }
      onOpenChange(false);
    },
    onError: (e) => {
      const message = getErrorMessage(
        e,
        isEdit ? "Could not update menu" : "Failed to publish menu",
        DUPLICATE_MENU_MESSAGE,
      );
      if (message !== FIX_FIELDS) toast.error(message);
    },
    // A partly-failed publish still created the menu, so always refresh.
    onSettled: () => qc.invalidateQueries({ queryKey: ["mess-menus"] }),
  });

  const timeLabel = `${mealPresentation(meal).label} time`;
  const isBusy = saveMut.isPending;

  return (
    <Sheet open={open} onOpenChange={(v) => !isBusy && onOpenChange(v)}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 p-0",
          isMobile ? "max-h-[92dvh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="border-b border-border/70 p-5 pr-12 text-left">
          <SheetTitle>{isEdit ? "Edit menu" : "Publish menu"}</SheetTitle>
          <SheetDescription>
            {isEdit
              ? "Change the meal, day, time or items. Students see the update straight away."
              : `For ${formatMenuDate(menuDate)}. Students see it as soon as you publish.`}
          </SheetDescription>
        </SheetHeader>

        <form
          id={formId}
          noValidate
          className="flex-1 space-y-5 overflow-y-auto p-5"
          onSubmit={(e) => {
            e.preventDefault();
            saveMut.mutate();
          }}
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Meal</legend>
            <div className="grid grid-cols-2 gap-2">
              {mealOptions.map((m) => {
                const p = mealPresentation(m);
                const isTaken = takenMeals.has(m);
                const isOn = meal === m;
                return (
                  <label
                    key={m}
                    className={cn(
                      "flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl border p-2 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      isOn
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border/70 text-foreground hover:bg-accent",
                      isTaken && "cursor-not-allowed opacity-50 hover:bg-transparent",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${formId}-meal`}
                      value={m}
                      checked={isOn}
                      disabled={isTaken}
                      onChange={() => setMeal(m)}
                      className="sr-only"
                    />
                    <IconTile icon={p.icon} tone={p.tone} size="sm" />
                    <span className="min-w-0 leading-tight">
                      <span className="block truncate">{p.label}</span>
                      {isTaken ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Already published
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
            {errors.meal ? <p className="text-xs text-destructive">{errors.meal}</p> : null}
          </fieldset>

          <div className={cn("grid gap-4", isEdit && "grid-cols-2")}>
            {isEdit ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${formId}-date`}>Date</Label>
                <div className="relative">
                  <CalendarDays
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id={`${formId}-date`}
                    type="date"
                    value={menuDate}
                    onChange={(e) => setMenuDate(e.target.value)}
                    aria-invalid={!!errors.menuDate || undefined}
                    className="h-10 rounded-xl pl-9"
                  />
                </div>
                {errors.menuDate ? (
                  <p className="text-xs text-destructive">{errors.menuDate}</p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-time`}>{timeLabel}</Label>
              <div className="relative">
                <Clock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={`${formId}-time`}
                  type="time"
                  value={serveTime}
                  onChange={(e) => setServeTime(e.target.value)}
                  className="h-10 rounded-xl pl-9"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${formId}-title`}>
              Title <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <div className="relative">
              <Tag
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id={`${formId}-title`}
                value={title}
                maxLength={120}
                placeholder="e.g. Sunday special"
                onChange={(e) => setTitle(e.target.value)}
                aria-invalid={!!errors.title || undefined}
                className="h-10 rounded-xl pl-9"
              />
            </div>
            {errors.title ? <p className="text-xs text-destructive">{errors.title}</p> : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor={`${formId}-items`}>Menu items</Label>
              <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
                {itemCount} item{itemCount === 1 ? "" : "s"}
              </span>
            </div>
            <Textarea
              id={`${formId}-items`}
              rows={6}
              value={items}
              placeholder={"One item per line, e.g.\nAloo paratha\nCurd\nTea"}
              onChange={(e) => setItems(e.target.value)}
              aria-invalid={!!errors.items || undefined}
              aria-describedby={`${formId}-items-hint`}
              className="rounded-xl"
            />
            <p id={`${formId}-items-hint`} className="text-xs text-muted-foreground">
              Write one dish per line — they appear in this order for students.
            </p>
            {errors.items ? <p className="text-xs text-destructive">{errors.items}</p> : null}
          </div>
        </form>

        <SheetFooter className="flex-row gap-2 border-t border-border/70 p-4 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="h-10 flex-1 rounded-xl sm:flex-none"
            disabled={isBusy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            className="h-10 flex-1 rounded-xl sm:flex-none"
            disabled={isBusy || itemCount === 0}
          >
            {isBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : isEdit ? (
              <Save className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            {isEdit ? "Save changes" : "Publish"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
