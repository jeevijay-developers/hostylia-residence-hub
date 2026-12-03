import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WardenEditField } from "@/components/warden/profile/WardenProfileField";
import { cn } from "@/lib/utils";
import { ACCOUNTANT_PROFILE_FIELD_META, type AccountantProfileFieldName } from "./fields";
import type { AccountantProfileFieldBinding } from "./use-accountant-profile";

/** Label + control + inline error — the Warden's field wrapper, shared as-is. */
export { WardenEditField as AccountantEditField };

/**
 * One editable profile field, bound to `model.edit.fields[name]` and rendered
 * from ACCOUNTANT_PROFILE_FIELD_META (label, "ac-*" id, input type, select
 * options). Same markup as the Warden's WardenProfileField (44px controls,
 * aria-invalid + aria-describedby on errors).
 */
export function AccountantProfileField({
  name,
  fields,
  className,
}: {
  name: AccountantProfileFieldName;
  fields: Record<AccountantProfileFieldName, AccountantProfileFieldBinding>;
  className?: string;
}) {
  const meta = ACCOUNTANT_PROFILE_FIELD_META[name];
  const binding = fields[name];
  const describedBy = binding.error ? `${meta.id}-error` : undefined;

  return (
    <WardenEditField
      label={meta.label}
      htmlFor={meta.id}
      error={binding.error}
      className={className}
    >
      {meta.kind === "select" ? (
        <Select value={binding.value} onValueChange={binding.onChange}>
          <SelectTrigger
            id={meta.id}
            className="min-h-11"
            aria-invalid={binding.error ? true : undefined}
            aria-describedby={describedBy}
          >
            <SelectValue placeholder={meta.placeholder} />
          </SelectTrigger>
          <SelectContent>
            {meta.options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          id={meta.id}
          type={meta.type ?? "text"}
          inputMode={meta.inputMode}
          autoComplete={meta.autoComplete}
          maxLength={meta.maxLength}
          placeholder={meta.placeholder || undefined}
          value={binding.value}
          onChange={(e) => binding.onChange(e.target.value)}
          className={cn(
            "min-h-11",
            meta.type === "date" &&
              "scheme-light dark:scheme-dark [&::-webkit-calendar-picker-indicator]:cursor-pointer",
          )}
          aria-invalid={binding.error ? true : undefined}
          aria-describedby={describedBy}
        />
      )}
    </WardenEditField>
  );
}
