import { Loader2, Save, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { PROFILE_FIELD_META, PROFILE_SECTION_LABELS, type ProfileEditSection } from "./fields";
import { ProfileField } from "./ProfileFormFields";
import type { StudentProfileModel } from "./use-student-profile";

/**
 * Edit sheet for one profile section (bottom sheet on phones, side sheet on
 * wider screens). It is open while `model.edit.target === section`; closing
 * it discards the draft (`edit.cancel`), Save runs the shared save mutation
 * (`edit.save`), which closes it on success.
 *
 * It shows exactly the section's fields; if a save is rejected because a field
 * of ANOTHER section is invalid (e.g. a legacy value the schema now rejects),
 * that field is shown too, under "Also needs fixing", so it can be fixed here.
 */
export function ProfileEditSheet({
  model,
  section,
  title,
  description,
}: {
  model: StudentProfileModel;
  section: ProfileEditSection;
  /** Defaults to "Edit <section label>". */
  title?: string;
  description?: string;
}) {
  const isMobile = useIsMobile();
  const { edit } = model;
  const open = edit.target === section;
  const visible = edit.visibleFields(section);
  const own = visible.filter((name) => PROFILE_FIELD_META[name].section === section);
  const others = visible.filter((name) => PROFILE_FIELD_META[name].section !== section);
  const sectionLabel = PROFILE_SECTION_LABELS[section];

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !edit.isSaving) edit.cancel();
      }}
    >
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 p-0",
          // The shared Sheet's close (X) button is its only direct <button>
          // child (our content is a <form>): give it a 40px tap target.
          "[&>button]:right-3 [&>button]:top-3 [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full",
          isMobile ? "max-h-[90vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
        // No SheetTrigger exists (sheets open via edit.begin), so Radix would
        // drop focus on <body>; send it back to the Edit button instead. This
        // fires after the exit animation, when that button is enabled again.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          edit.returnFocus();
        }}
      >
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!edit.isSaving) edit.save();
          }}
        >
          <SheetHeader className="px-5 pb-3 pr-14 pt-5 text-left">
            <SheetTitle>{title ?? `Edit ${sectionLabel.toLowerCase()}`}</SheetTitle>
            <SheetDescription>
              {description ?? "Changes are saved to your hostel record."}
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
            {own.map((name) => (
              <ProfileField key={name} name={name} edit={edit} />
            ))}

            {others.length > 0 ? (
              <fieldset className="space-y-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                <legend className="px-1 text-sm font-semibold text-destructive">
                  Also needs fixing
                </legend>
                <p className="text-xs text-muted-foreground">
                  These saved details no longer pass validation. Fix them to save your changes.
                </p>
                {others.map((name) => (
                  <ProfileField key={name} name={name} edit={edit} />
                ))}
              </fieldset>
            ) : null}
          </div>

          <SheetFooter className="flex-row gap-2 border-t border-border px-5 py-4 sm:justify-end sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              className="min-h-10 flex-1 sm:flex-none"
              disabled={edit.isSaving}
              onClick={edit.cancel}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Cancel
            </Button>
            <Button type="submit" className="min-h-10 flex-1 sm:flex-none" disabled={edit.isSaving}>
              {edit.isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              Save Changes
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
