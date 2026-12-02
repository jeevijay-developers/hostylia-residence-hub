import { useRef, useState } from "react";
import { ChevronRight, LogOut } from "lucide-react";

import { SignOutDialog } from "@/components/dashboard/SignOutDialog";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

/**
 * "Sign out" row, styled like a section card header. Confirms with the shared
 * SignOutDialog (same "Sign out?" wording the top bar uses for students), which
 * signs out, clears the persisted property and redirects to /login.
 *
 * The dialog is fully controlled (no AlertDialogTrigger), so Radix has nothing
 * to return focus to on Cancel / Escape; `handleOpenChange` puts it back on the
 * row button once the dialog has closed.
 */
export function SignOutCard() {
  const [isDialogOpen, setDialogOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  function handleOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) requestAnimationFrame(() => buttonRef.current?.focus());
  }

  return (
    <>
      <section className={cn(softCardClasses, "p-3 sm:p-4")}>
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setDialogOpen(true)}
          aria-haspopup="dialog"
          className="group flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <IconTile icon={LogOut} tone="danger" size="md" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold text-destructive">
              Sign out
            </span>
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">
              Sign out of Hostylia on this device
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </section>
      <SignOutDialog
        open={isDialogOpen}
        onOpenChange={handleOpenChange}
        title="Sign out?"
        confirmLabel="Sign out"
      />
    </>
  );
}
