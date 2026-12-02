import type { ReactNode } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { PROFILE_FIELD_META, type ProfileFieldName } from "./fields";
import type { StudentProfileModel } from "./use-student-profile";

/** Label + control + inline error (error text is linked via aria-describedby). */
export function EditField({
  label,
  htmlFor,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
        {label}
      </Label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One editable profile field, wired to the model's binding (value, live
 * validation, blur validation, error) and rendered from PROFILE_FIELD_META
 * (label, id, input type, max length, select options).
 */
export function ProfileField({
  name,
  edit,
  className,
}: {
  name: ProfileFieldName;
  edit: StudentProfileModel["edit"];
  className?: string;
}) {
  const meta = PROFILE_FIELD_META[name];
  const binding = edit.fields[name];
  const describedBy = binding.error ? `${meta.id}-error` : undefined;

  return (
    <EditField label={meta.label} htmlFor={meta.id} error={binding.error} className={className}>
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
          type={meta.type}
          inputMode={meta.inputMode}
          autoComplete={meta.autoComplete}
          maxLength={meta.maxLength}
          placeholder={meta.placeholder}
          value={binding.value}
          onChange={(e) => binding.onChange(e.target.value)}
          onBlur={binding.onBlur}
          aria-invalid={binding.error ? true : undefined}
          aria-describedby={describedBy}
        />
      )}
    </EditField>
  );
}
