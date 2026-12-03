import type { ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Camera, ClipboardList, ListPlus, Loader2, Save, X, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { cn } from "@/lib/utils";
import type { WardenProfileFieldName } from "./fields";
import { useWardenProfile, type WardenProfileModel } from "./use-warden-profile";
import { WardenProfileField } from "./WardenProfileField";

const SCREEN_TITLE = "Edit Profile";
const WIDTH = "max-w-3xl";

const REQUIRED_FIELDS: WardenProfileFieldName[] = [
  "fullName",
  "phone",
  "email",
  "emergencyContactName",
  "emergencyContactNumber",
];

const OPTIONAL_FIELDS: WardenProfileFieldName[] = [
  "alternatePhone",
  "dateOfBirth",
  "gender",
  "bloodGroup",
  "addrLine1",
  "addrCity",
  "addrState",
  "addrPincode",
];

/**
 * Full-page profile form (/warden/profile/edit): every editable field at
 * once, the photo picker, and Save (validates + writes, then returns to
 * /warden/profile). Same groups as before ("Required details" / "Optional
 * details"); data, validation and writes come from `useWardenProfile` in
 * "form" mode, so this page and the profile screen's sheets cannot drift.
 */
export function WardenProfileForm() {
  const navigate = useNavigate();
  const result = useWardenProfile({
    mode: "form",
    onSaved: () => void navigate({ to: "/warden/profile" }),
  });

  if (result.status === "loading") return <FormSkeleton />;

  if (result.status === "error") {
    return (
      <WardenScreen title={SCREEN_TITLE} className={WIDTH}>
        <WardenErrorState
          title="We couldn't load your profile."
          onRetry={result.retry}
          isRetrying={result.isRetrying}
        />
      </WardenScreen>
    );
  }

  const { model } = result;
  const { edit } = model;

  return (
    <WardenScreen title={SCREEN_TITLE} className={WIDTH}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!edit.isSaving && edit.draft.fullName.trim()) edit.save();
        }}
      >
        <PhotoCard model={model} />

        <FormSection icon={ClipboardList} tone="primary" title="Required details">
          {REQUIRED_FIELDS.map((name) => (
            <WardenProfileField key={name} name={name} edit={edit} />
          ))}
        </FormSection>

        <FormSection icon={ListPlus} tone="violet" title="Optional details">
          {OPTIONAL_FIELDS.map((name) => (
            <WardenProfileField
              key={name}
              name={name}
              edit={edit}
              className={name === "addrLine1" ? "sm:col-span-2" : undefined}
            />
          ))}
        </FormSection>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button asChild variant="outline" className="min-h-10">
            <Link to="/warden/profile">
              <X className="h-4 w-4" aria-hidden="true" />
              Cancel
            </Link>
          </Button>
          <Button
            type="submit"
            id="warden-profile-save-btn"
            className="min-h-10"
            disabled={edit.isSaving || !edit.draft.fullName.trim()}
            aria-busy={edit.isSaving || undefined}
          >
            {edit.isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            Save changes
          </Button>
        </div>
      </form>
    </WardenScreen>
  );
}

function PhotoCard({ model }: { model: WardenProfileModel }) {
  const { photo, identity } = model;
  return (
    <section
      aria-label="Profile photo"
      className={cn(softCardClasses, "flex items-center gap-4 p-4")}
    >
      <Avatar className="h-16 w-16 rounded-full ring-4 ring-background">
        <AvatarImage src={photo.displayUrl} alt="" className="object-cover" />
        <AvatarFallback className="rounded-full bg-primary/15 font-display text-xl font-bold text-primary">
          {identity.initial}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-semibold text-foreground">Profile photo</p>
        <p className="text-xs text-muted-foreground">
          {photo.hasPendingChange
            ? "New photo ready. It is saved with your changes."
            : "Choose a clear photo of your face."}
        </p>
      </div>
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
      <Button
        type="button"
        variant="outline"
        className="min-h-10 shrink-0"
        disabled={photo.isUploading}
        onClick={photo.startChange}
      >
        {photo.isUploading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Camera className="h-4 w-4" aria-hidden="true" />
        )}
        <span className="max-sm:sr-only">Change photo</span>
      </Button>
    </section>
  );
}

function FormSection({
  icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon;
  tone: StudentTone;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")}>
      <h2 className="flex items-center gap-3 text-base font-semibold text-foreground">
        <IconTile icon={icon} tone={tone} size="sm" />
        {title}
      </h2>
      <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function FormSkeleton() {
  return (
    <WardenScreen title={SCREEN_TITLE} className={WIDTH}>
      <span className="sr-only" role="status">
        Loading your profile…
      </span>
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-80 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    </WardenScreen>
  );
}
