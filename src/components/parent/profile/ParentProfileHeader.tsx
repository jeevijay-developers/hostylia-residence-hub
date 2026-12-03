import {
  Briefcase,
  Camera,
  CircleCheck,
  CircleMinus,
  Eye,
  ImageUp,
  Loader2,
  Phone,
  Trash2,
  UserRoundPen,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { TonePill, softCardClasses, toneBlobClasses } from "@/components/student/ui";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { guardianStatusLabel } from "./profile-format";
import type { ParentProfileModel } from "./use-parent-profile";

/**
 * Parent profile header (the parent version of the student ProfileHeaderCard):
 * circular photo with a camera button (View / Change / Remove — changes
 * persist immediately, as before), name, "Parent" + account status pill, and
 * a Mobile | Children | Occupation strip. The parent top bar has its own fill,
 * so this is a soft card rather than the student's edge-to-edge wash.
 */
export function ParentProfileHeader({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const { identity, photo, edit, children } = model;
  const hasPhoto = !!photo.displayUrl;
  const childCount = children.relations.filter((r) => r.students).length;

  return (
    <section
      aria-label={t("parent.profileScreen.summaryLabel")}
      className={cn(softCardClasses, "relative isolate overflow-hidden p-4 sm:p-5")}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -right-20 -top-20 -z-10 h-56 w-56 rounded-full blur-3xl",
          toneBlobClasses.primary,
        )}
      />

      <div className="flex items-center gap-4 sm:gap-5">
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
              <span className="sr-only">{t("parent.profileScreen.photo.uploading")}</span>
            </span>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={photo.isUploading}
                aria-label={t("parent.profileScreen.photo.options")}
                className="absolute -bottom-1 -right-1 grid h-10 w-10 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem disabled={!hasPhoto} onSelect={() => photo.setViewOpen(true)}>
                <Eye className="h-4 w-4" aria-hidden="true" />
                {t("parent.profileScreen.photo.view")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={photo.isUploading} onSelect={photo.startChange}>
                <ImageUp className="h-4 w-4" aria-hidden="true" />
                {t("parent.profileScreen.photo.change")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!hasPhoto || photo.isRemoving}
                onSelect={photo.remove}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t("parent.profileScreen.photo.remove")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-bold leading-tight text-foreground wrap-break-word sm:text-2xl">
            {identity.fullName}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("parent.profileScreen.role")}</p>
          {identity.isActive ? (
            <TonePill tone="success" icon={CircleCheck} size="md" className="mt-2">
              {t("parent.profileScreen.active")}
            </TonePill>
          ) : (
            <TonePill tone="muted" icon={CircleMinus} size="md" className="mt-2">
              {guardianStatusLabel(t, identity.rawStatus) ?? t("parent.profileScreen.inactive")}
            </TonePill>
          )}
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-3 divide-x divide-border/70 border-t border-border/70 pt-4">
        <HeaderCell icon={Phone} label={t("parent.profileScreen.mobile")} value={identity.phone} />
        <HeaderCell
          icon={Users}
          label={t("parent.profileScreen.children")}
          value={children.isLoading || children.isError ? null : String(childCount)}
        />
        <HeaderCell
          icon={Briefcase}
          label={t("parent.profileScreen.occupation")}
          value={identity.occupation}
        />
      </dl>

      <div className="mt-4 flex justify-end">
        <Button
          type="button"
          variant="outline"
          className="min-h-10"
          id="parent-profile-edit-btn"
          onClick={edit.begin}
          disabled={edit.isOpen}
        >
          <UserRoundPen className="h-4 w-4" aria-hidden="true" />
          {t("parent.profileScreen.editProfile")}
        </Button>
      </div>

      <Dialog open={photo.isViewOpen} onOpenChange={photo.setViewOpen}>
        <DialogContent className="flex flex-col items-center gap-4">
          <DialogHeader>
            <DialogTitle>{t("parent.profileScreen.photo.dialogTitle")}</DialogTitle>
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

function HeaderCell({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 items-start gap-2 px-2 first:pl-0 last:pr-0 sm:gap-3 sm:px-4">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-sm font-semibold text-foreground wrap-break-word">
          {value ? (
            value
          ) : (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">{t("parent.profileScreen.notProvided")}</span>
            </>
          )}
        </dd>
      </div>
    </div>
  );
}
