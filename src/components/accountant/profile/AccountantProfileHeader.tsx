import { useEffect, useRef } from "react";
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  Calculator,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  HelpCircle,
  IdCard,
  ImageUp,
  Loader2,
  Pencil,
  RotateCw,
  Save,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

import { TonePill, toneBlobClasses } from "@/components/student/ui";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ACCOUNTANT_PROFILE_SECTION_LABELS } from "./fields";
import type { AccountantProfileModel } from "./use-accountant-profile";

/** Accountant status pill: colour + icon + text ("Pending" is the old page's inactive wording). */
export function AccountantStatusPill({
  model,
  size = "sm",
  unavailableLabel = "Unavailable",
}: {
  model: AccountantProfileModel;
  size?: "sm" | "md";
  unavailableLabel?: string;
}) {
  const { identity } = model;
  if (identity.isActive === null) {
    return (
      <TonePill tone="muted" icon={HelpCircle} size={size}>
        {unavailableLabel}
      </TonePill>
    );
  }
  return identity.isActive ? (
    <TonePill tone="success" icon={CheckCircle2} size={size}>
      Active
    </TonePill>
  ) : (
    <TonePill tone="warning" icon={Clock} size={size}>
      Pending
    </TonePill>
  );
}

/**
 * Open profile header (no card, like the student and warden profiles): a soft
 * wash that starts right under the top bar and runs to the screen edges, a
 * circular photo with a camera button (View / Change / Remove photo), name,
 * role and status pills, and a Property | Employee ID strip. While a
 * photo-only edit is open it also shows the Save / Cancel bar (an uploaded
 * photo is only kept once saved — same as the old page).
 */
export function AccountantProfileHeader({ model }: { model: AccountantProfileModel }) {
  const { identity, photo, edit } = model;
  const hasPhoto = !!photo.displayUrl;

  // The photo-only Save / Cancel bar unmounts on Cancel and on a successful
  // save, taking the focused button with it. Send focus to the camera button
  // (after the commit, so it is no longer disabled by an abandoned upload)
  // unless focus has already gone somewhere else.
  const { isEditingPhoto, triggerRef } = photo;
  const wasEditingPhotoRef = useRef(isEditingPhoto);
  useEffect(() => {
    const wasEditingPhoto = wasEditingPhotoRef.current;
    wasEditingPhotoRef.current = isEditingPhoto;
    if (!wasEditingPhoto || isEditingPhoto || edit.target !== null) return;
    const active = document.activeElement;
    if (!active || active === document.body) triggerRef.current?.focus();
  }, [isEditingPhoto, edit.target, triggerRef]);

  return (
    <section
      aria-label="Your profile summary"
      className={cn(
        // Cancels the shell's padding (px-4 / sm:px-6, top py-6 / sm:py-8) so
        // the wash runs edge to edge directly under the top bar.
        "relative isolate -mx-4 -mt-6 overflow-hidden border-b border-border/70 px-4 pb-5 pt-6",
        "sm:-mx-6 sm:-mt-8 sm:px-6 sm:pt-8",
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-linear-to-b from-transparent via-primary/[0.03] to-primary/[0.07]"
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -right-24 top-1/4 -z-10 h-72 w-72 rounded-full blur-3xl",
          toneBlobClasses.primary,
        )}
      />

      <div className="relative flex items-center gap-4 sm:gap-5">
        {/* Photo + camera button */}
        <div className="relative shrink-0">
          <input
            ref={photo.fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) photo.onFileSelected(file);
              e.target.value = "";
            }}
          />
          <Avatar className="h-24 w-24 rounded-full shadow-card-ambient ring-4 ring-background sm:h-28 sm:w-28">
            <AvatarImage src={photo.displayUrl} alt="" className="object-cover" />
            <AvatarFallback className="rounded-full bg-primary/15 font-display text-3xl font-bold text-primary">
              {identity.initial}
            </AvatarFallback>
          </Avatar>
          {photo.isUploading ? (
            <span className="absolute inset-0 grid place-items-center rounded-full bg-background/70">
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
              <span className="sr-only">Uploading photo</span>
            </span>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                ref={photo.triggerRef}
                type="button"
                disabled={photo.isUploading}
                aria-label="Profile photo options"
                className="absolute -bottom-1 -right-1 grid h-10 w-10 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem disabled={!hasPhoto} onSelect={() => photo.setViewOpen(true)}>
                <Eye className="h-4 w-4" aria-hidden="true" />
                View photo
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={photo.isUploading || (edit.target !== null && edit.target !== "photo")}
                onSelect={photo.startChange}
              >
                <ImageUp className="h-4 w-4" aria-hidden="true" />
                Change photo
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!hasPhoto || photo.isRemoving}
                onSelect={photo.remove}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Remove photo
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Identity */}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-bold leading-tight text-foreground wrap-break-word sm:text-2xl">
            {identity.fullName || "—"}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <TonePill tone="primary" icon={Calculator} size="md">
              Accountant
            </TonePill>
            {model.assignment.isLoading ? (
              <Skeleton className="h-7 w-20 rounded-full" />
            ) : (
              <AccountantStatusPill model={model} size="md" unavailableLabel="Status unavailable" />
            )}
          </div>
        </div>
      </div>

      {photo.isEditingPhoto ? <PhotoEditBar model={model} /> : null}

      <AssignmentStrip assignment={model.assignment} />

      {/* View photo dialog */}
      <Dialog open={photo.isViewOpen} onOpenChange={photo.setViewOpen}>
        <DialogContent className="flex flex-col items-center gap-4">
          <DialogHeader>
            <DialogTitle>Profile photo</DialogTitle>
          </DialogHeader>
          {photo.displayUrl ? (
            <img
              src={photo.displayUrl}
              alt={identity.fullName || "Accountant"}
              className="max-h-[60vh] w-full rounded-xl object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function PhotoEditBar({ model }: { model: AccountantProfileModel }) {
  const { photo, edit } = model;
  const blockingLabels = edit.errorFieldLabels;
  // The sheet for the first failing section also lists every other failing
  // field ("Also needs fixing"), so one button reaches all of them.
  const fixSection = edit.errorSections[0];

  return (
    <div
      role="region"
      aria-label="Save new photo"
      className="relative mt-4 space-y-2 rounded-2xl border border-border/70 bg-card/80 p-3"
    >
      <p className="text-sm text-foreground">
        {photo.isUploading
          ? "Uploading your photo…"
          : photo.hasPendingChange
            ? "Your new photo is ready. Save it to update your profile."
            : "Choose a new photo, then save it."}
      </p>
      {blockingLabels.length > 0 ? (
        <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Some saved details need fixing before the photo can be saved: {blockingLabels.join(", ")}.
          Fix them, and your new photo is saved along with your changes.
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {fixSection ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            disabled={edit.isSaving || photo.isUploading}
            onClick={() => edit.continueIn(fixSection)}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Fix {ACCOUNTANT_PROFILE_SECTION_LABELS[fixSection].toLowerCase()}
          </Button>
        ) : null}
        {/* Cancel stays enabled while uploading: a late upload is discarded. */}
        <Button
          type="button"
          variant="outline"
          className="min-h-10"
          disabled={edit.isSaving}
          onClick={edit.cancel}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          Cancel
        </Button>
        <Button
          type="button"
          id="accountant-profile-save-btn"
          className="min-h-10"
          disabled={edit.isSaving || photo.isUploading || !photo.hasPendingChange}
          aria-busy={edit.isSaving || undefined}
          onClick={edit.save}
        >
          {edit.isSaving ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-4 w-4" aria-hidden="true" />
          )}
          Save photo
        </Button>
      </div>
    </div>
  );
}

function AssignmentStrip({ assignment }: { assignment: AccountantProfileModel["assignment"] }) {
  if (assignment.isUnavailable) {
    return (
      <div
        role="alert"
        className="relative mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/20 bg-destructive/5 p-3"
      >
        <span className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Couldn't load your assignment.
        </span>
        <Button type="button" variant="outline" className="min-h-10" onClick={assignment.retry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  }

  return (
    <dl
      className="relative mt-5 grid grid-cols-2 divide-x divide-border/70"
      aria-busy={assignment.isLoading || undefined}
    >
      <StripCell
        icon={Building2}
        label="Property"
        value={assignment.propertyLabel}
        isLoading={assignment.isLoading}
        emptyLabel="Not assigned"
      />
      <StripCell
        icon={assignment.employeeId ? BadgeCheck : IdCard}
        label="Employee ID"
        value={assignment.employeeId}
        isLoading={assignment.isLoading}
      />
    </dl>
  );
}

function StripCell({
  icon: Icon,
  label,
  value,
  isLoading,
  emptyLabel = "Not provided",
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  isLoading: boolean;
  /** Screen-reader text for the "—" shown when there is no value. */
  emptyLabel?: string;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2 px-2 first:pl-0 last:pr-0 sm:gap-3 sm:px-4">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary sm:h-6 sm:w-6" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-sm font-semibold text-foreground wrap-break-word sm:text-base">
          {isLoading ? (
            <Skeleton className="mt-1 h-4 w-14" />
          ) : value ? (
            value
          ) : (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">{emptyLabel}</span>
            </>
          )}
        </dd>
      </div>
    </div>
  );
}
