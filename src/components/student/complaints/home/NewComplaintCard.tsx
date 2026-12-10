import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  AlignLeft,
  AlertCircle,
  EyeOff,
  FileText,
  Info,
  Loader2,
  RotateCw,
  Send,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";

import { softCardClasses, toneTextClasses } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { COMPLAINT_PRIORITY_AUTO_NOTE, complaintFormSchema } from "@/schemas/complaint";
import { categoryVisual, formatSla } from "../complaint-category";
import { complaintPriorityMeta } from "../complaint-priority";
import {
  MAX_COMPLAINT_PHOTOS,
  validateComplaintPhoto,
  type ComplaintFormValues,
  type StudentSelf,
} from "../create-complaint";
import { useComplaintCategories, useCreateComplaint, type ComplaintWriteAccess } from "../queries";
import { ComplaintPhotoPicker, type PickedPhoto } from "./ComplaintPhotoPicker";

// Limits come from the shared schema (one schema per entity) so the counter and
// maxLength can never drift from what submit accepts.
const TITLE_MIN = complaintFormSchema.shape.title.minLength ?? 3;
const TITLE_MAX = complaintFormSchema.shape.title.maxLength ?? 160;
const DESCRIPTION_MIN = complaintFormSchema.shape.description.minLength ?? 5;
const DESCRIPTION_MAX = complaintFormSchema.shape.description.maxLength ?? 4000;

type FieldKey = "category_id" | "title" | "description";
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_MESSAGES: Record<FieldKey, string> = {
  category_id: "Choose a category.",
  title: `Enter a short title (${TITLE_MIN} to ${TITLE_MAX} characters).`,
  description: `Describe the issue in at least ${DESCRIPTION_MIN} characters.`,
};

function isFieldKey(key: unknown): key is FieldKey {
  return key === "category_id" || key === "title" || key === "description";
}

/** Friendly per-field messages from the shared complaintFormSchema (never raw Zod text). */
function validateFields(values: ComplaintFormValues): FieldErrors {
  const result = complaintFormSchema.safeParse(values);
  if (result.success) return {};
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (isFieldKey(key) && !errors[key]) errors[key] = FIELD_MESSAGES[key];
  }
  return errors;
}

export interface NewComplaintCardProps {
  student: StudentSelf;
  access: ComplaintWriteAccess;
  /** Category to preselect (from ?category=). Ignored unless it is an active category. */
  initialCategoryId?: string;
  /**
   * Bumped by the page for each "go to the form" request ("New Complaint" tile,
   * ?new=true, empty-state action). Each new value focuses the Category picker
   * as soon as it can take focus (after the categories load); if they fail to
   * load or there are none, the form heading is focused instead.
   */
  focusRequest: number;
  /** Called after a successful submit (the form has already been reset). */
  onSubmitted: () => void;
  className?: string;
}

/**
 * The "New Complaint" form on the Complaints home. Same insert path as the
 * legacy ComplaintForm (submitStudentComplaint via useCreateComplaint): RLS
 * (can_student_edit_complaints) and the insert triggers stay the authority.
 */
export function NewComplaintCard({
  student,
  access,
  initialCategoryId,
  focusRequest,
  onSubmitted,
  className,
}: NewComplaintCardProps) {
  const uid = useId();
  const ids = {
    heading: `${uid}-heading`,
    category: `${uid}-category`,
    categoryHint: `${uid}-category-hint`,
    categoryError: `${uid}-category-error`,
    title: `${uid}-title`,
    titleError: `${uid}-title-error`,
    description: `${uid}-description`,
    descriptionCount: `${uid}-description-count`,
    descriptionError: `${uid}-description-error`,
    priority: `${uid}-priority`,
    photos: `${uid}-photos`,
    anonymous: `${uid}-anonymous`,
    anonymousHint: `${uid}-anonymous-hint`,
  };

  const categoriesQ = useComplaintCategories(student.property_id);
  const create = useCreateComplaint(student);

  const [categoryId, setCategoryId] = useState(initialCategoryId ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [hasTriedSubmit, setHasTriedSubmit] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const photoSeq = useRef(0);
  const photosRef = useRef<PickedPhoto[]>([]);
  // Starts at 0 (not the mount-time value) so a request made while the form
  // was still a skeleton is honoured once it mounts.
  const handledFocusRequest = useRef(0);
  const shouldRefocusSubmit = useRef(false);

  // A new ?category= (Categories page "Raise" action) replaces the current pick.
  useEffect(() => {
    if (initialCategoryId) setCategoryId(initialCategoryId);
  }, [initialCategoryId]);

  // Revoke every preview URL when the form goes away.
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  useEffect(
    () => () => {
      for (const p of photosRef.current) URL.revokeObjectURL(p.previewUrl);
    },
    [],
  );

  const categories = categoriesQ.data ?? [];
  const selectedCategory = categories.find((c) => c.id === categoryId);
  // A stale / inactive preselected id is treated as "nothing chosen".
  const effectiveCategoryId = selectedCategory ? selectedCategory.id : "";
  const categoryDefault = selectedCategory
    ? complaintPriorityMeta(selectedCategory.default_priority)
    : null;

  const values: ComplaintFormValues = {
    category_id: effectiveCategoryId,
    title,
    description,
    is_anonymous: isAnonymous,
  };
  const errors = hasTriedSubmit ? validateFields(values) : {};
  const isPending = create.isPending;
  const canSubmit = access.canWrite && !isPending && categories.length > 0;
  const isCategoryPickerReady = categoriesQ.isSuccess && categories.length > 0;

  // Honour each new focus request once the categories have settled: the
  // Category trigger is disabled (and ignores focus()) while they load. If
  // they failed to load or none exist, land on the form heading instead.
  useEffect(() => {
    if (focusRequest <= handledFocusRequest.current) return;
    if (categoriesQ.isLoading) return;
    handledFocusRequest.current = focusRequest;
    const target = isCategoryPickerReady ? categoryTriggerRef.current : headingRef.current;
    // preventScroll so focusing doesn't cut the page's smooth scroll short.
    target?.focus({ preventScroll: true });
  }, [focusRequest, categoriesQ.isLoading, isCategoryPickerReady]);

  // The fieldset disables the focused Submit button while the request runs, so
  // focus falls to <body>. After a failure, put it back on Submit (a success
  // moves it to the list via onSubmitted instead).
  useEffect(() => {
    if (isPending || !shouldRefocusSubmit.current) return;
    shouldRefocusSubmit.current = false;
    submitRef.current?.focus();
  }, [isPending]);

  const addPhotos = (files: File[]) => {
    const room = MAX_COMPLAINT_PHOTOS - photos.length;
    const accepted: PickedPhoto[] = [];
    let problem: string | null = null;
    for (const file of files) {
      const invalid = validateComplaintPhoto(file);
      if (invalid) {
        problem ??= invalid;
        continue;
      }
      if (accepted.length >= room) {
        problem ??= `You can attach up to ${MAX_COMPLAINT_PHOTOS} photos.`;
        break;
      }
      photoSeq.current += 1;
      accepted.push({
        id: `photo-${photoSeq.current}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (problem) toast.error(problem);
    if (accepted.length > 0) setPhotos((prev) => [...prev, ...accepted]);
  };

  const removePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const reset = () => {
    for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    setPhotos([]);
    setCategoryId("");
    setTitle("");
    setDescription("");
    setIsAnonymous(false);
    setHasTriedSubmit(false);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSubmit) return;
    // Commit the error state (aria-invalid, aria-describedby, the message)
    // before focus moves, so screen readers announce the field as invalid.
    flushSync(() => setHasTriedSubmit(true));
    const fieldErrors = validateFields(values);
    if (fieldErrors.category_id) {
      categoryTriggerRef.current?.focus();
      return;
    }
    if (fieldErrors.title) {
      titleRef.current?.focus();
      return;
    }
    if (fieldErrors.description) {
      descriptionRef.current?.focus();
      return;
    }
    // Cleared on success; otherwise the effect above refocuses Submit once the
    // request settles (set up front so it can't miss a commit that lands first).
    shouldRefocusSubmit.current = true;
    create.mutate(
      { values, photos: photos.map((p) => p.file) },
      {
        onSuccess: ({ failedPhotos }) => {
          shouldRefocusSubmit.current = false;
          if (failedPhotos > 0) {
            toast.warning(
              `Complaint submitted, but ${failedPhotos} photo${failedPhotos === 1 ? "" : "s"} couldn't be attached.`,
            );
          } else {
            toast.success("Complaint submitted. You can track it under Your Complaints.");
          }
          reset();
          onSubmitted();
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  const describedBy = (...list: Array<string | false | undefined>) =>
    list.filter(Boolean).join(" ") || undefined;

  return (
    <section aria-labelledby={ids.heading} className={cn(softCardClasses, "p-5 sm:p-6", className)}>
      <h2
        id={ids.heading}
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-lg font-bold tracking-tight text-foreground focus:outline-none sm:text-xl"
      >
        New Complaint
      </h2>

      <form className="mt-4" noValidate onSubmit={onSubmit}>
        <fieldset disabled={isPending} className="min-w-0 space-y-4">
          <legend className="sr-only">Complaint details</legend>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Category */}
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.category}>
                Category <RequiredMark />
              </Label>
              <Select
                value={effectiveCategoryId}
                onValueChange={(v) => {
                  setCategoryId(v);
                }}
                disabled={categoriesQ.isLoading || categories.length === 0}
              >
                <SelectTrigger
                  id={ids.category}
                  ref={categoryTriggerRef}
                  aria-required="true"
                  aria-invalid={errors.category_id ? true : undefined}
                  aria-describedby={describedBy(
                    selectedCategory && ids.categoryHint,
                    errors.category_id && ids.categoryError,
                  )}
                  className={cn(errors.category_id && "border-destructive")}
                >
                  <SelectValue
                    placeholder={
                      <span className="inline-flex items-center gap-2">
                        <Wrench className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {categoriesQ.isLoading ? "Loading categories…" : "Select a category"}
                      </span>
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => {
                    const visual = categoryVisual(c.name);
                    const Icon = visual.icon;
                    return (
                      <SelectItem key={c.id} value={c.id} className="min-h-10">
                        <span className="inline-flex items-center gap-2">
                          <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                          {c.name}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>

              {categoriesQ.isError ? (
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-destructive">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>We couldn&apos;t load the categories.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-10 px-2 text-xs"
                    onClick={() => void categoriesQ.refetch()}
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Try again
                  </Button>
                </div>
              ) : categoriesQ.isSuccess && categories.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No complaint categories are set up for your hostel yet. Please contact the hostel
                  office.
                </p>
              ) : null}

              {selectedCategory && categoryDefault ? (
                <p id={ids.categoryHint} className="text-xs text-muted-foreground">
                  {selectedCategory.description ? (
                    <span className="block">{selectedCategory.description}</span>
                  ) : null}
                  <span className="inline-flex items-center gap-1">
                    <categoryDefault.icon
                      className={cn("h-3.5 w-3.5 shrink-0", toneTextClasses[categoryDefault.tone])}
                      aria-hidden="true"
                    />
                    Typical priority {categoryDefault.label}
                  </span>
                  {selectedCategory.sla_minutes ? (
                    <> · Target time {formatSla(selectedCategory.sla_minutes)}</>
                  ) : null}
                </p>
              ) : null}
              <FieldError id={ids.categoryError} message={errors.category_id} />
            </div>

            {/* Title */}
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.title}>
                Title <RequiredMark />
              </Label>
              <div className="relative">
                <FileText
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={ids.title}
                  ref={titleRef}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={TITLE_MAX}
                  autoComplete="off"
                  placeholder="Enter a short title"
                  aria-required="true"
                  aria-invalid={errors.title ? true : undefined}
                  aria-describedby={describedBy(errors.title && ids.titleError)}
                  className={cn("pl-10", errors.title && "border-destructive")}
                />
              </div>
              <FieldError id={ids.titleError} message={errors.title} />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor={ids.description}>
              Description <RequiredMark />
            </Label>
            <div className="relative">
              <AlignLeft
                className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Textarea
                id={ids.description}
                ref={descriptionRef}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={DESCRIPTION_MAX}
                rows={4}
                placeholder="Describe your issue in detail…"
                aria-required="true"
                aria-invalid={errors.description ? true : undefined}
                aria-describedby={describedBy(
                  ids.descriptionCount,
                  errors.description && ids.descriptionError,
                )}
                className={cn("min-h-28 pl-10", errors.description && "border-destructive")}
              />
            </div>
            {/* Counter sits under the field (not over it) so scrolling text never runs beneath it. */}
            <div className="flex items-start justify-between gap-3">
              <FieldError id={ids.descriptionError} message={errors.description} />
              <span
                id={ids.descriptionCount}
                className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground"
              >
                <span className="sr-only">Characters used: </span>
                {description.length.toLocaleString("en-IN")}/
                {DESCRIPTION_MAX.toLocaleString("en-IN")}
              </span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Priority: set by the database from the title + description (CMP1). */}
            <div className="min-w-0 space-y-1.5">
              <p id={ids.priority} className="text-sm font-medium leading-none text-foreground">
                Priority
              </p>
              <p className="flex items-start gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-2.5 text-sm text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {COMPLAINT_PRIORITY_AUTO_NOTE} Safety, security and outage issues are handled
                  first.
                </span>
              </p>
            </div>

            {/* Photos */}
            <div className="min-w-0 space-y-1.5">
              <p id={ids.photos} className="text-sm font-medium leading-none text-foreground">
                Add Photos <span className="font-normal text-muted-foreground">(optional)</span>
              </p>
              <ComplaintPhotoPicker
                photos={photos}
                onAdd={addPhotos}
                onRemove={removePhoto}
                disabled={isPending}
                labelId={ids.photos}
              />
            </div>
          </div>

          {/* Anonymous */}
          <div className="flex items-start gap-3 rounded-2xl border border-border bg-muted/30 p-4">
            <Switch
              id={ids.anonymous}
              checked={isAnonymous}
              onCheckedChange={setIsAnonymous}
              aria-describedby={ids.anonymousHint}
              className="mt-0.5"
            />
            <div className="min-w-0 space-y-0.5">
              <Label
                htmlFor={ids.anonymous}
                className="flex cursor-pointer items-center gap-1.5 font-semibold"
              >
                <EyeOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Submit anonymously
              </Label>
              <p id={ids.anonymousHint} className="text-xs text-muted-foreground">
                Hostel staff won&apos;t see your name on this complaint or on your replies. Your
                room may still be shown so the issue can be fixed, and you can track the status here
                as usual.
              </p>
            </div>
          </div>

          {!student.allocation ? (
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              You don&apos;t have an active room allocation, so this complaint will be filed against
              the hostel rather than a room.
            </p>
          ) : null}

          {access.canEdit && !access.kycComplete ? (
            <KycGateNotice message="Complete your KYC to submit a complaint." />
          ) : null}

          <Button
            ref={submitRef}
            type="submit"
            size="lg"
            className="h-12 w-full rounded-2xl text-base"
            disabled={!canSubmit}
          >
            {isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-5 w-5" aria-hidden="true" />
            )}
            {isPending ? "Submitting…" : "Submit Complaint"}
          </Button>
        </fieldset>
      </form>
    </section>
  );
}

function RequiredMark() {
  return (
    <span className="text-destructive" aria-hidden="true">
      *
    </span>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="flex items-start gap-1.5 text-xs text-destructive">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}
