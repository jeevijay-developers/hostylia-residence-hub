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
import { AccountantProfileField } from "./AccountantProfileField";
import {
  ACCOUNTANT_PROFILE_FIELD_META,
  ACCOUNTANT_PROFILE_SECTION_LABELS,
  type AccountantProfileEditSection,
  type AccountantProfileFieldName,
} from "./fields";
import type { AccountantProfileModel } from "./use-accountant-profile";

/** City + State side by side (as on the old form); everything else full width. */
function FieldList({
  names,
  fields,
}: {
  names: AccountantProfileFieldName[];
  fields: AccountantProfileModel["edit"]["fields"];
}) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4">
      {names.map((name) => (
        <AccountantProfileField
          key={name}
          name={name}
          fields={fields}
          className={name === "addrCity" || name === "addrState" ? "col-span-1" : "col-span-2"}
        />
      ))}
    </div>
  );
}

/**
 * Edit sheet for one profile section (bottom sheet on phones, side sheet from
 * md) — the Warden's sheet pattern. Open while `model.edit.target ===
 * section`; closing it discards the draft (`edit.cancel`); Save runs the
 * shared save mutation, which validates and writes every field and closes
 * the sheet on success.
 *
 * If a save is rejected because a field of ANOTHER section is invalid (e.g. a
 * legacy value the schema now rejects), that field is shown too, under "Also
 * needs fixing", so it can be fixed without leaving the sheet.
 */
export function AccountantProfileEditSheet({
  model,
  section,
}: {
  model: AccountantProfileModel;
  section: AccountantProfileEditSection;
}) {
  const isMobile = useIsMobile();
  const { edit } = model;
  const open = edit.target === section;
  const visible = edit.visibleFields(section);
  const own = visible.filter((name) => ACCOUNTANT_PROFILE_FIELD_META[name].section === section);
  const others = visible.filter((name) => ACCOUNTANT_PROFILE_FIELD_META[name].section !== section);
  const sectionLabel = ACCOUNTANT_PROFILE_SECTION_LABELS[section];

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
          // The Sheet's close (X) button is its only direct <button> child
          // (our content is a <form>): give it a 40px tap target.
          "[&>button]:right-3 [&>button]:top-3 [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full",
          isMobile ? "max-h-[90vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
        // No SheetTrigger (sheets open via edit.begin), so send focus back to
        // the section's Edit button once the sheet has closed.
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
            <SheetTitle>Edit {sectionLabel.toLowerCase()}</SheetTitle>
            <SheetDescription>
              Changes are saved to your staff profile.
              {/* Reached from the photo bar's "Fix …" button: the photo rides along. */}
              {model.photo.hasPendingChange ? " Your new photo is saved with them." : null}
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
            <FieldList names={own} fields={edit.fields} />

            {others.length > 0 ? (
              <fieldset className="space-y-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                <legend className="px-1 text-sm font-semibold text-destructive">
                  Also needs fixing
                </legend>
                <p className="text-xs text-muted-foreground">
                  These saved details no longer pass validation. Fix them to save your changes.
                </p>
                <FieldList names={others} fields={edit.fields} />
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
            <Button
              type="submit"
              id={`accountant-profile-save-${section}-btn`}
              className="min-h-10 flex-1 sm:flex-none"
              disabled={edit.isSaving}
              aria-busy={edit.isSaving || undefined}
            >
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
