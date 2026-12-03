import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Info, Loader2, MapPin } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { lookupIndianPincode } from "@/lib/pincode.functions";
import { cn } from "@/lib/utils";
import { academicYearOptions, matchCourses } from "./academic-options";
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
  if (name === "academicYear") return <AcademicYearField edit={edit} className={className} />;
  if (name === "courseName") return <CourseField edit={edit} className={className} />;
  if (name === "addrPincode") return <PincodeField edit={edit} className={className} />;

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

/** Academic year / batch: a dropdown of recent academic years ("2026-27"). A saved
 * value outside that range (older free-text data) stays selectable so it is never lost. */
function AcademicYearField({
  edit,
  className,
}: {
  edit: StudentProfileModel["edit"];
  className?: string;
}) {
  const meta = PROFILE_FIELD_META.academicYear;
  const binding = edit.fields.academicYear;
  const options = academicYearOptions();
  const current = binding.value.trim();
  const all = current && !options.includes(current) ? [current, ...options] : options;
  return (
    <EditField label={meta.label} htmlFor={meta.id} error={binding.error} className={className}>
      <Select value={current || undefined} onValueChange={binding.onChange}>
        <SelectTrigger
          id={meta.id}
          className="min-h-11"
          aria-invalid={binding.error ? true : undefined}
          aria-describedby={binding.error ? `${meta.id}-error` : undefined}
        >
          <SelectValue placeholder="Select your batch" />
        </SelectTrigger>
        <SelectContent>
          {all.map((year) => (
            <SelectItem key={year} value={year}>
              {year.replace("-", "–")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </EditField>
  );
}

/** Course: free text with typeahead suggestions (coaching programmes and common
 * degrees). Accessible combobox: arrow keys move, Enter picks, Escape closes. */
function CourseField({
  edit,
  className,
}: {
  edit: StudentProfileModel["edit"];
  className?: string;
}) {
  const meta = PROFILE_FIELD_META.courseName;
  const binding = edit.fields.courseName;
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = isOpen ? matchCourses(binding.value) : [];
  const showList = isOpen && suggestions.length > 0;
  const describedBy = binding.error ? `${meta.id}-error` : undefined;

  const pick = (course: string) => {
    binding.onChange(course);
    setIsOpen(false);
    setActive(-1);
  };

  return (
    <EditField label={meta.label} htmlFor={meta.id} error={binding.error} className={className}>
      <div className="relative">
        <Input
          id={meta.id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          maxLength={meta.kind === "input" ? meta.maxLength : undefined}
          placeholder="e.g. JEE Main, NEET-UG, B.Tech"
          value={binding.value}
          onChange={(e) => {
            binding.onChange(e.target.value);
            setIsOpen(true);
            setActive(-1);
          }}
          onFocus={() => setIsOpen(true)}
          onBlur={() => {
            setIsOpen(false);
            binding.onBlur();
          }}
          onKeyDown={(e) => {
            if (!showList) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
            } else if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              const course = suggestions[active];
              if (course) pick(course);
            } else if (e.key === "Escape") {
              setIsOpen(false);
            }
          }}
          aria-invalid={binding.error ? true : undefined}
          aria-describedby={describedBy}
        />
        {showList ? (
          <ul
            id={listId}
            role="listbox"
            aria-label="Course suggestions"
            className="absolute inset-x-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
          >
            {suggestions.map((course, i) => (
              <li
                key={course}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown (not click) so the pick lands before the input's blur closes the list
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(course);
                }}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-2.5 text-sm text-popover-foreground",
                  i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
                )}
              >
                {course}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </EditField>
  );
}

/** PIN code: once the student types a valid 6-digit PIN, city and state are filled
 * from India Post (via the signed-in `lookupIndianPincode` server function). Both
 * stay editable. A PIN that was already saved does not overwrite saved city/state
 * until the student changes it. */
function PincodeField({
  edit,
  className,
}: {
  edit: StudentProfileModel["edit"];
  className?: string;
}) {
  const meta = PROFILE_FIELD_META.addrPincode;
  const binding = edit.fields.addrPincode;
  const { addrCity, addrState } = edit.fields;
  const lookup = useServerFn(lookupIndianPincode);
  const isTouched = useRef(false);
  const appliedPin = useRef<string | null>(null);

  const pin = binding.value.trim();
  const candidate = /^[1-9]\d{5}$/.test(pin) ? pin : null;
  const debouncedPin = useDebouncedValue(candidate, 300);
  const pinQ = useQuery({
    queryKey: ["pincode-lookup", debouncedPin],
    enabled: isTouched.current && !!debouncedPin,
    staleTime: Infinity,
    retry: false,
    queryFn: () => lookup({ data: { pin: debouncedPin ?? "" } }),
  });

  const result = pinQ.data;
  useEffect(() => {
    if (!result?.found || !debouncedPin || pin !== debouncedPin) return;
    if (appliedPin.current === debouncedPin) return;
    appliedPin.current = debouncedPin;
    if (result.city) addrCity.onChange(result.city);
    if (result.state) addrState.onChange(result.state);
    // The bindings are recreated every render; apply once per settled PIN only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, debouncedPin, pin]);

  const statusId = `${meta.id}-status`;
  const isLooking =
    isTouched.current && !!candidate && (candidate !== debouncedPin || pinQ.isFetching);
  let status: ReactNode = null;
  if (isLooking) {
    status = (
      <>
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Finding city and state…
      </>
    );
  } else if (isTouched.current && candidate && result?.found) {
    status = (
      <>
        <CircleCheck className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        {[result.city, result.state].filter(Boolean).join(", ")}
      </>
    );
  } else if (isTouched.current && candidate && result && !result.found) {
    status = (
      <>
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        {result.unavailable
          ? "Couldn't look up this PIN right now. Enter city and state yourself."
          : "We couldn't find this PIN. Check it, or enter city and state yourself."}
      </>
    );
  }

  return (
    <EditField label={meta.label} htmlFor={meta.id} error={binding.error} className={className}>
      <div className="relative">
        <MapPin
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id={meta.id}
          type="text"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={6}
          placeholder="6-digit PIN code"
          className="pl-9"
          value={binding.value}
          onChange={(e) => {
            isTouched.current = true;
            binding.onChange(e.target.value);
          }}
          onBlur={binding.onBlur}
          aria-invalid={binding.error ? true : undefined}
          aria-describedby={
            cn(binding.error && `${meta.id}-error`, status && statusId) || undefined
          }
        />
      </div>
      <p
        id={statusId}
        aria-live="polite"
        className={cn(
          "flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground",
          !status && "sr-only",
        )}
      >
        {status ?? "City and state fill in automatically from the PIN code."}
      </p>
    </EditField>
  );
}
