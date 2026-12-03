import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EditField } from "@/components/student/profile/ProfileFormFields";
import { Input } from "@/components/ui/input";

/**
 * The guardian's mobile number in the edit forms: the sign-in identity, so it
 * is read-only (only hostel staff can change it). A real read-only Input with
 * a label and hint, so it matches the editable inputs beside it and screen
 * readers announce it with its name.
 */
export function ParentReadOnlyPhoneField({ phone }: { phone: string | null }) {
  const { t } = useTranslation();
  return (
    <EditField label={t("parent.profileScreen.mobile")} htmlFor="p-phone">
      <div className="relative">
        <Lock
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id="p-phone"
          type="tel"
          readOnly
          value={phone || t("parent.profileScreen.notProvided")}
          aria-describedby="p-phone-hint"
          className="h-11 pl-10 text-muted-foreground"
        />
      </div>
      <p id="p-phone-hint" className="text-xs text-muted-foreground">
        {t("parent.profileScreen.mobileLocked")}
      </p>
    </EditField>
  );
}
