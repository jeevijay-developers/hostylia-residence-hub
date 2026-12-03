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
import { WARDEN_PROFILE_FIELD_META, type WardenProfileFieldName } from "./fields";
import type { WardenProfileModel } from "./use-warden-profile";

/** Label + control + inline error (the error is linked via aria-describedby). */
export function WardenEditField({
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
 * One editable profile field, bound to `model.edit.fields[name]` and rendered
 * from WARDEN_PROFILE_FIELD_META (label, id, input type, select options).
 */
export function WardenProfileField({
  name,
  edit,
  className,
}: {
  name: WardenProfileFieldName;
  edit: WardenProfileModel["edit"];
  className?: string;
}) {
  const meta = WARDEN_PROFILE_FIELD_META[name];
  const binding = edit.fields[name];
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
