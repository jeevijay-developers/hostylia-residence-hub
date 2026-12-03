import { Link, useNavigate } from "@tanstack/react-router";
import { Camera, ClipboardList, Loader2, Lock, Save, Trash2, X } from "lucide-react";

import { AccountantErrorState, AccountantScreen } from "@/components/accountant/ui";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AccountantEditField, AccountantProfileField } from "./AccountantProfileField";
import { useAccountantProfile, type AccountantProfileModel } from "./use-accountant-profile";

const SCREEN_TITLE = "Edit Profile";
const WIDTH = "max-w-3xl";

/**
 * Full-page profile form (/accountant/profile/edit), kept to exactly what that
 * route always offered: the photo (Change / Remove — Remove only clears the
 * draft, saved with Save), Full Name, Phone and the read-only Email. Save is
 * enabled only when Full Name and Phone are filled (as before), validates
 * with accountantProfileEditSchema and writes full_name, phone and
 * avatar_path, then returns to /accountant/profile. Data, validation and the
 * write come from `useAccountantProfile` in "form" mode.
 */
export function AccountantProfileForm() {
  const navigate = useNavigate();
  const result = useAccountantProfile({
    mode: "form",
    onSaved: () => void navigate({ to: "/accountant/profile" }),
  });

  if (result.status === "loading") return <FormSkeleton />;

  if (result.status === "error") {
    return (
      <AccountantScreen title={SCREEN_TITLE} className={WIDTH}>
        <AccountantErrorState
          title="We couldn't load your profile."
          onRetry={result.retry}
          isRetrying={result.isRetrying}
        />
      </AccountantScreen>
    );
  }

  const { model } = result;
  const { edit } = model;
  const canSave = !edit.isSaving && !!edit.draft.fullName.trim() && !!edit.draft.phone.trim();

  return (
    <AccountantScreen title={SCREEN_TITLE} className={WIDTH}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) edit.save();
        }}
      >
        <PhotoCard model={model} />

        <section className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")}>
          <h2 className="flex items-center gap-3 text-base font-semibold text-foreground">
            <IconTile icon={ClipboardList} tone="primary" size="sm" />
            Account details
          </h2>
          <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2">
            <AccountantProfileField name="fullName" fields={edit.fields} />
            <AccountantProfileField name="phone" fields={edit.fields} />
            <AccountantEditField label="Email" htmlFor="ac-email" className="sm:col-span-2">
              <Input
                id="ac-email"
                type="email"
                value={model.profile.email ?? ""}
                placeholder="Not provided"
                disabled
                readOnly
                className="min-h-11"
                aria-describedby="ac-email-hint"
              />
              <p
                id="ac-email-hint"
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Email can't be changed here.
              </p>
            </AccountantEditField>
          </div>
        </section>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button asChild variant="outline" className="min-h-10">
            <Link to="/accountant/profile">
              <X className="h-4 w-4" aria-hidden="true" />
              Cancel
            </Link>
          </Button>
          <Button
            type="submit"
            id="accountant-profile-save-btn"
            className="min-h-10"
            disabled={!canSave}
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
    </AccountantScreen>
  );
}

function PhotoCard({ model }: { model: AccountantProfileModel }) {
  const { photo, identity, edit } = model;
  const hasDraftPhoto = !!edit.draft.avatarPath;
  return (
    <section
      aria-label="Profile photo"
      className={cn(softCardClasses, "flex flex-wrap items-center gap-4 p-4")}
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
            ? "Photo change ready. It is saved with your changes."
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
      <div className="flex shrink-0 gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-10"
          disabled={photo.isUploading}
          onClick={photo.startChange}
        >
          {photo.isUploading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Camera className="h-4 w-4" aria-hidden="true" />
          )}
          {/* Icon-only on phones (as on the warden form) so the text column keeps its width. */}
          <span className="max-sm:sr-only">{hasDraftPhoto ? "Change photo" : "Add photo"}</span>
        </Button>
        {hasDraftPhoto ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-10 text-destructive hover:text-destructive"
            onClick={photo.remove}
            aria-label="Remove photo"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span className="max-sm:sr-only">Remove</span>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function FormSkeleton() {
  return (
    <AccountantScreen title={SCREEN_TITLE} className={WIDTH}>
      <span className="sr-only" role="status">
        Loading your profile…
      </span>
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    </AccountantScreen>
  );
}
