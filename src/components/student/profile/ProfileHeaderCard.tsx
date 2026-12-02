import {
  AlertCircle,
  Building2,
  Camera,
  DoorClosed,
  Eye,
  ImageUp,
  Layers,
  Loader2,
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
import { PROFILE_FIELD_META, PROFILE_FIELD_NAMES } from "./fields";
import type { StudentProfileModel } from "./use-student-profile";

/**
 * Profile header (mockup 33): not a card — an open area that runs up behind the
 * transparent top bar, with a soft mint wash on the right and a bottom border.
 * Circular photo (the user asked for a circle, not the mockup's rounded square) (camera button for View / Change / Remove), name, admission
 * number, status pill and a Building | Block | Room strip. While a photo-only edit is open it also
 * shows the Save / Cancel bar (an uploaded photo is only kept once saved).
 */
export function ProfileHeaderCard({ model }: { model: StudentProfileModel }) {
  const { identity, photo, placement, canEdit, edit } = model;
  const status = identity.statusPresentation;
  const hasPhoto = !!photo.displayUrl;
  const showPhotoMenu = hasPhoto || canEdit;

  return (
    <section
      aria-label="Your profile summary"
      className={cn(
        // Bleeds to the screen edges (cancels the shell's px-4 / sm:px-6) and, below lg, up
        // behind the sticky top bar (4rem) plus the shell's top padding (py-6 / sm:py-8), so the
        // wash starts at the very top as in the mockup. At lg the top bar sits outside the
        // scrolling area, so it only cancels the page padding there.
        "relative isolate -mx-4 -mt-22 overflow-hidden border-b border-border/70 px-4 pb-5 pt-22",
        "sm:-mx-6 sm:-mt-24 sm:px-6 sm:pt-24 lg:-mt-8 lg:pt-8",
      )}
    >
      {/* Soft mint wash on the right, fading out towards the top-left (no card, no fill at the top). */}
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
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -bottom-24 right-6 -z-10 h-48 w-80 rounded-full opacity-70 blur-2xl",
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

          {showPhotoMenu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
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
                {canEdit ? (
                  <>
                    <DropdownMenuItem
                      disabled={
                        photo.isUploading || (edit.target !== null && edit.target !== "photo")
                      }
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
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        {/* Identity */}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-bold leading-tight text-foreground wrap-break-word sm:text-2xl">
            {identity.fullName}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            <abbr title="Admission number" className="no-underline">
              ID
            </abbr>
            : <span className="font-medium text-foreground/80">{identity.admissionNumber}</span>
          </p>
          <TonePill tone={status.tone} icon={status.icon} size="md" className="mt-2">
            {status.label}
          </TonePill>
        </div>
      </div>

      {photo.isEditingPhoto ? <PhotoEditBar model={model} /> : null}

      <PlacementStrip placement={placement} />

      {/* View photo dialog */}
      <Dialog open={photo.isViewOpen} onOpenChange={photo.setViewOpen}>
        <DialogContent className="flex flex-col items-center gap-4">
          <DialogHeader>
            <DialogTitle>Profile photo</DialogTitle>
          </DialogHeader>
          {photo.displayUrl ? (
            <img
              src={photo.displayUrl}
              alt={identity.fullName}
              className="max-h-[60vh] w-full rounded-xl object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function PhotoEditBar({ model }: { model: StudentProfileModel }) {
  const { photo, edit } = model;
  const blockingLabels = PROFILE_FIELD_NAMES.filter(
    (name) => edit.errors[PROFILE_FIELD_META[name].errorKey] !== undefined,
  ).map((name) => PROFILE_FIELD_META[name].label);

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
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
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
          className="min-h-10"
          disabled={edit.isSaving || photo.isUploading || !photo.hasPendingChange}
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

function PlacementStrip({ placement }: { placement: StudentProfileModel["placement"] }) {
  // Only a failed allocation query with no cached bed hides the strip; a failed
  // building-name lookup just leaves Building as "—" (the Hostel Stay card on
  // the Academic tab offers a retry).
  if (placement.allocError && !placement.isAllocated) {
    return (
      <div className="relative mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/20 bg-destructive/5 p-3">
        <span className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Couldn't load your room details.
        </span>
        <Button type="button" variant="outline" className="min-h-10" onClick={placement.retry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  }

  const room = placement.roomNumber
    ? placement.bedCode
      ? `${placement.roomNumber} · Bed ${placement.bedCode}`
      : placement.roomNumber
    : null;

  return (
    <dl
      className="relative mt-5 grid grid-cols-3 divide-x divide-border/70"
      aria-busy={placement.isLoading || undefined}
    >
      <PlacementCell
        icon={Building2}
        label="Building"
        value={placement.propertyName}
        isLoading={placement.isLoading}
        emptyLabel={placement.propertyError ? "Could not load" : undefined}
      />
      <PlacementCell
        icon={Layers}
        label="Block"
        value={placement.blockName}
        isLoading={placement.isLoading}
      />
      <PlacementCell icon={DoorClosed} label="Room" value={room} isLoading={placement.isLoading} />
    </dl>
  );
}

function PlacementCell({
  icon: Icon,
  label,
  value,
  isLoading,
  emptyLabel = "Not allocated",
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
