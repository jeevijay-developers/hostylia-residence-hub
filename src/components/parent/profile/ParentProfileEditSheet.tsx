import { Loader2, Save, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EditField } from "@/components/student/profile/ProfileFormFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { ParentReadOnlyPhoneField } from "./ParentReadOnlyPhoneField";
import type { GuardianEditField, ParentProfileModel } from "./use-parent-profile";

interface FieldSpec {
  name: GuardianEditField;
  id: string;
  labelKey: string;
  /** Key in model.edit.errors (Zod issue path[0]). */
  errorKey: string;
  type?: string;
  autoComplete?: string;
  className?: string;
}

const PERSONAL_FIELDS: FieldSpec[] = [
  {
    name: "fullName",
    id: "p-name",
    labelKey: "fullName",
    errorKey: "fullName",
    autoComplete: "name",
  },
  {
    name: "occupation",
    id: "p-occ",
    labelKey: "occupation",
    errorKey: "occupation",
    autoComplete: "organization-title",
  },
  {
    name: "email",
    id: "p-email",
    labelKey: "email",
    errorKey: "email",
    type: "email",
    autoComplete: "email",
  },
];

/** id of the shared address-group error (guardianSelfEditSchema reports `address` as one issue). */
const ADDRESS_ERROR_ID = "p-address-error";

const ADDRESS_FIELDS: FieldSpec[] = [
  {
    name: "addrLine1",
    id: "p-addr1",
    labelKey: "addressLine",
    errorKey: "address",
    autoComplete: "street-address",
    className: "sm:col-span-2",
  },
  {
    name: "addrCity",
    id: "p-city",
    labelKey: "city",
    errorKey: "address",
    autoComplete: "address-level2",
  },
  {
    name: "addrState",
    id: "p-state",
    labelKey: "state",
    errorKey: "address",
    autoComplete: "address-level1",
  },
  {
    name: "addrPincode",
    id: "p-pin",
    labelKey: "pincode",
    errorKey: "address",
    autoComplete: "postal-code",
  },
];

/**
 * One sheet for the guardian's editable details (bottom sheet on phones, side
 * sheet on wider screens). All fields are saved together, exactly as the old
 * inline edit mode did (model.edit.save). Mobile number is read-only: it is
 * the sign-in identity and only hostel staff can change it.
 */
export function ParentProfileEditSheet({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { edit, identity } = model;

  const addressError = edit.errors.address;

  function renderField(f: FieldSpec, showError: boolean) {
    const error = showError ? edit.errors[f.errorKey] : undefined;
    // Address inputs share one group error shown below the grid: mark each
    // input invalid and point it at that message.
    const groupError = !showError ? edit.errors[f.errorKey] : undefined;
    const describedBy = error ? `${f.id}-error` : groupError ? ADDRESS_ERROR_ID : undefined;
    return (
      <EditField
        key={f.name}
        label={t(`parent.profileScreen.${f.labelKey}`)}
        htmlFor={f.id}
        error={error}
        className={f.className}
      >
        <Input
          id={f.id}
          type={f.type ?? "text"}
          autoComplete={f.autoComplete}
          value={edit.fields[f.name]}
          onChange={(e) => edit.setField(f.name, e.target.value)}
          className="h-11"
          aria-invalid={error || groupError ? true : undefined}
          aria-describedby={describedBy}
        />
      </EditField>
    );
  }

  return (
    <Sheet
      open={edit.isOpen}
      onOpenChange={(next) => {
        if (!next && !edit.isSaving) edit.cancel();
      }}
    >
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 p-0",
          "[&>button]:right-3 [&>button]:top-3 [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full",
          isMobile ? "max-h-[90vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
        onCloseAutoFocus={(e) => {
          // No SheetTrigger: put focus back on the Edit button that opened it.
          e.preventDefault();
          if (!edit.returnFocus()) document.getElementById("parent-profile-edit-btn")?.focus();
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
            <SheetTitle>{t("parent.profileScreen.editTitle")}</SheetTitle>
            <SheetDescription>{t("parent.profileScreen.editDescription")}</SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-4">
            <fieldset className="space-y-4">
              <legend className="mb-3 text-sm font-semibold text-foreground">
                {t("parent.profileScreen.personalTitle")}
              </legend>
              {renderField(PERSONAL_FIELDS[0], true)}
              <ParentReadOnlyPhoneField phone={identity.phone} />
              {renderField(PERSONAL_FIELDS[1], true)}
              {renderField(PERSONAL_FIELDS[2], true)}
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="mb-3 text-sm font-semibold text-foreground">
                {t("parent.profileScreen.address")}
              </legend>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {ADDRESS_FIELDS.map((f) => renderField(f, false))}
              </div>
              {addressError ? (
                <p id={ADDRESS_ERROR_ID} role="alert" className="text-xs text-destructive">
                  {addressError}
                </p>
              ) : null}
            </fieldset>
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
              {t("parent.profileScreen.cancel")}
            </Button>
            <Button
              type="submit"
              id="parent-profile-save-btn"
              className="min-h-10 flex-1 sm:flex-none"
              disabled={edit.isSaving}
            >
              {edit.isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              {t("parent.profileScreen.save")}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
