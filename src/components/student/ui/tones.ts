/**
 * Tone vocabulary for the redesigned student screens (Home, Fees, Gate Pass).
 *
 * Every tone routes through an existing semantic token in `src/styles.css`
 * (defined for both `:root` and `.dark`) — never raw hex. "violet" uses the
 * `neutral-accent` token, the documented neutral icon accent (Design.md), so it
 * never collides with a status colour. Status meaning (success / warning /
 * danger) must always be paired with an icon and text by the caller.
 */
export type StudentTone =
  "primary" | "success" | "warning" | "danger" | "info" | "violet" | "muted";

/** Soft tinted background + matching foreground (icon tiles, pills). */
export const toneSoftClasses: Record<StudentTone, string> = {
  primary: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
  danger: "bg-destructive/10 text-destructive",
  info: "bg-info/10 text-info",
  violet: "bg-neutral-accent/10 text-neutral-accent",
  muted: "bg-muted text-muted-foreground",
};

/** Foreground colour only (bare icons, emphasised text). */
export const toneTextClasses: Record<StudentTone, string> = {
  primary: "text-primary",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  info: "text-info",
  violet: "text-neutral-accent",
  muted: "text-muted-foreground",
};

/** Solid fill + its readable foreground (hero banners, timeline "done" dots). */
export const toneSolidClasses: Record<StudentTone, string> = {
  primary: "bg-primary text-primary-foreground",
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive text-destructive-foreground",
  info: "bg-info text-info-foreground",
  violet: "bg-neutral-accent text-neutral-accent-foreground",
  muted: "bg-muted text-foreground",
};

/** Faint decorative fill (corner blobs, background shapes) — always aria-hidden. */
export const toneBlobClasses: Record<StudentTone, string> = {
  primary: "bg-primary/10",
  success: "bg-success/10",
  warning: "bg-warning/10",
  danger: "bg-destructive/10",
  info: "bg-info/10",
  violet: "bg-neutral-accent/10",
  muted: "bg-muted",
};

/**
 * Card surface lightly tinted in the tone (e.g. an overdue invoice row or a
 * rejected gate-pass row): tinted border + very faint wash over the card colour.
 */
export const toneSurfaceClasses: Record<StudentTone, string> = {
  primary: "border-primary/20 bg-primary/5",
  success: "border-success/20 bg-success/5",
  warning: "border-warning/20 bg-warning/5",
  danger: "border-destructive/20 bg-destructive/5",
  info: "border-info/20 bg-info/5",
  violet: "border-neutral-accent/20 bg-neutral-accent/5",
  muted: "border-border bg-card",
};

/** Base classes for the rounded "soft card" used across the student screens. */
export const softCardClasses = "rounded-2xl border border-border/70 bg-card shadow-card-ambient";
