import { Lock } from "lucide-react";

/**
 * Shown on tabs with editable sections when the hostel has turned profile
 * editing off (`!model.canEdit`), explaining why the Edit buttons are missing.
 */
export function EditingLockedNote() {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-border/60 bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground">
      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        Editing is turned off by your hostel. Ask your warden if any of these details need changing.
      </span>
    </p>
  );
}
