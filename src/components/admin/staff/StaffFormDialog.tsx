import { useEffect, useState, type ReactNode } from "react";
import { Info, Loader2, Lock, Send, Settings2, UserCog, UserPlus } from "lucide-react";

import {
  PermissionEditor,
  RoleDefaultsSummary,
} from "@/components/admin/staff/StaffPermissionViews";
import {
  STAFF_ROLE_LABEL,
  isStaffRole,
  type StaffRow,
} from "@/components/admin/staff/staff-permissions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  displayIndianPhone,
  emailSchema,
  indianMobileSchema,
  normalizeIndianPhone,
} from "@/schemas/auth";
import {
  ACCOUNTANT_IMPLICIT_ACCESS,
  effectiveStaffPermissions,
  isStaffPermissionsCustomized,
  staffRoleDefaults,
  type StaffPermissionKey,
  type StaffRole,
} from "@/schemas/staff-permissions";

export interface StaffFormValues {
  role: StaffRole;
  email: string;
  name: string;
  phone: string;
  /** A block id, or "ALL" for property-wide (Warden only). */
  blockId: string;
  customize: boolean;
  /** Every catalog key of the role (src/schemas/staff-permissions.ts) with its value. */
  permissions: Record<StaffPermissionKey, boolean>;
}

/** Contacts already used by active / invited staff of this property (a quick local hint; the
 * server's check at submit time is the real one). */
export interface ActiveContacts {
  phones: Set<string>;
  emails: Set<string>;
}

/**
 * Starting permissions for the editor: what the person really has today (role defaults for a new
 * invite), so turning "Customize permissions" on and saving changes nothing by itself.
 */
function seedPermissions(
  role: StaffRole,
  row: StaffRow | null,
): Record<StaffPermissionKey, boolean> {
  return row ? effectiveStaffPermissions(role, row.permissions) : staffRoleDefaults(role);
}

function initialValues(row: StaffRow | null): StaffFormValues {
  if (!row || !isStaffRole(row.role)) {
    return {
      role: "WARDEN",
      email: "",
      name: "",
      phone: "",
      blockId: "ALL",
      customize: false,
      permissions: staffRoleDefaults("WARDEN"),
    };
  }
  const role = row.role;
  return {
    role,
    email: row.profile?.email ?? "",
    name: row.profile?.full_name ?? "",
    phone: row.profile?.phone ? displayIndianPhone(row.profile.phone) : "",
    blockId: row.block_id ?? "ALL",
    customize: isStaffPermissionsCustomized(role, row.permissions),
    permissions: seedPermissions(role, row),
  };
}

/**
 * Add staff and Edit staff — one form with the same fields (role, email, name, phone, block
 * access, permissions), matching the Staff table's columns. Role and email are fixed once the
 * account exists (the login identity and RLS role), so on Edit they are shown locked.
 */
export function StaffFormDialog({
  open,
  onOpenChange,
  row,
  blocks,
  activeContacts,
  serverContactError,
  isSaving,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present when editing. */
  row: StaffRow | null;
  blocks: { id: string; name: string }[];
  activeContacts: ActiveContacts;
  /** A duplicate phone / email the server reported on the last submit. */
  serverContactError?: string | null;
  isSaving: boolean;
  onSubmit: (values: StaffFormValues) => void;
}) {
  const isEdit = !!row;
  const [v, setV] = useState<StaffFormValues>(() => initialValues(row));
  const [isSubmitted, setIsSubmitted] = useState(false);
  const patch = (next: Partial<StaffFormValues>) => setV((cur) => ({ ...cur, ...next }));

  // Every open starts from the person being edited, or a blank Add form.
  useEffect(() => {
    if (!open) return;
    setV(initialValues(row));
    setIsSubmitted(false);
  }, [open, row]);

  const phone = v.phone.trim();
  const email = v.email.trim().toLowerCase();
  const errors: Partial<Record<"name" | "email" | "phone", string>> = {};
  if (v.name.trim().length < 2) errors.name = "Enter their full name (at least 2 characters)";
  if (!isEdit) {
    if (!email) errors.email = "Enter their email — the invitation goes there";
    else if (!emailSchema.safeParse(email).success) errors.email = "Enter a valid email address";
    else if (activeContacts.emails.has(email)) errors.email = "This email is already registered.";
  }
  if (!phone) errors.phone = "Enter their phone number";
  else if (!indianMobileSchema.safeParse(phone).success) {
    errors.phone = "Enter a valid 10-digit Indian mobile number";
  } else if (!isEdit && phone && activeContacts.phones.has(normalizeIndianPhone(phone))) {
    errors.phone = "This mobile number is already registered.";
  }
  const hasErrors = Object.keys(errors).length > 0;
  const shown = isSubmitted ? errors : {};
  // Duplicates are worth showing straight away, not only after Submit.
  const emailMessage =
    shown.email ?? (errors.email?.includes("already") ? errors.email : undefined);
  const phoneMessage =
    shown.phone ?? (errors.phone?.includes("already") ? errors.phone : undefined);

  return (
    <Dialog open={open} onOpenChange={(o) => (!o && isSaving ? undefined : onOpenChange(o))}>
      <DialogContent className="flex max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:max-w-2xl sm:rounded-2xl">
        <DialogHeader className="border-b border-border px-6 pb-4 pt-6">
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? (
              <UserCog aria-hidden="true" className="h-5 w-5 text-primary" />
            ) : (
              <UserPlus aria-hidden="true" className="h-5 w-5 text-primary" />
            )}
            {isEdit ? `Edit ${STAFF_ROLE_LABEL[v.role] ?? "staff"}` : "Add staff"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change their details, block access and permissions. Role and email can't change."
              : "They get an invitation by email and access once they sign in."}
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            setIsSubmitted(true);
            // The server checks duplicates again on every submit, so its last message never
            // blocks a corrected resubmit.
            if (!hasErrors) onSubmit(v);
          }}
        >
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
            <section aria-labelledby="staff-details-heading" className="space-y-4">
              <FormSectionTitle id="staff-details-heading" step={1} title="Details" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="staff-role" label="Role" isRequired isLocked={isEdit}>
                  {isEdit ? (
                    <Locked id="staff-role" value={STAFF_ROLE_LABEL[v.role] ?? v.role} />
                  ) : (
                    <Select
                      value={v.role}
                      disabled={isSaving}
                      onValueChange={(next) => {
                        if (!isStaffRole(next)) return;
                        patch({
                          role: next,
                          blockId: "ALL",
                          customize: false,
                          permissions: staffRoleDefaults(next),
                        });
                      }}
                    >
                      <SelectTrigger id="staff-role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="WARDEN">Warden</SelectItem>
                        <SelectItem value="ACCOUNTANT">Accountant</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field
                  id="staff-email"
                  label="Email"
                  isRequired
                  isLocked={isEdit}
                  error={isEdit ? undefined : emailMessage}
                >
                  {isEdit ? (
                    <Locked id="staff-email" value={v.email || "—"} />
                  ) : (
                    <Input
                      id="staff-email"
                      type="email"
                      autoComplete="off"
                      disabled={isSaving}
                      aria-invalid={!!emailMessage}
                      value={v.email}
                      placeholder="name@example.com"
                      onChange={(e) => patch({ email: e.target.value })}
                    />
                  )}
                </Field>
                <Field id="staff-name" label="Full name" isRequired error={shown.name}>
                  <Input
                    id="staff-name"
                    autoComplete="off"
                    disabled={isSaving}
                    aria-invalid={!!shown.name}
                    value={v.name}
                    placeholder="Full name"
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </Field>
                <Field
                  id="staff-phone"
                  label="Phone"
                  isRequired
                  error={phoneMessage}
                  hint={
                    !isEdit && phone && !phoneMessage
                      ? "They can sign in with this number and a one-time code."
                      : undefined
                  }
                >
                  <Input
                    id="staff-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    disabled={isSaving}
                    aria-invalid={!!phoneMessage}
                    value={v.phone}
                    placeholder="+91 98765 43210"
                    onChange={(e) => patch({ phone: e.target.value })}
                  />
                </Field>
              </div>

              {serverContactError ? (
                <p className="text-xs font-medium text-destructive">{serverContactError}</p>
              ) : null}
            </section>

            <section aria-labelledby="staff-access-heading" className="space-y-4">
              <FormSectionTitle id="staff-access-heading" step={2} title="Access" />

              {v.role === "WARDEN" ? (
                <Field
                  id="staff-block"
                  label="Block access"
                  hint="Narrows what they can change to one block. Leave on All blocks for property-wide access."
                >
                  <Select
                    value={v.blockId}
                    disabled={isSaving}
                    onValueChange={(blockId) => patch({ blockId })}
                  >
                    <SelectTrigger id="staff-block">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All blocks (property-wide)</SelectItem>
                      {blocks.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              <div className="rounded-xl border border-border/80">
                <div className="flex items-start justify-between gap-3 px-4 py-3.5">
                  <div className="flex items-start gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Settings2 className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <Label htmlFor="staff-customize" className="text-sm font-semibold">
                        Customize permissions
                      </Label>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {v.role === "WARDEN"
                          ? "Off = the standard Warden access to hostel operations (no cash collection). On = choose module by module, including optional cash collection."
                          : "Off = the standard Accountant access to finance. On = choose finance actions one by one."}
                      </p>
                    </div>
                  </div>
                  <Switch
                    id="staff-customize"
                    disabled={isSaving}
                    checked={v.customize}
                    onCheckedChange={(on) =>
                      patch({
                        customize: on,
                        // On: start from what they have today. Off: back to the role defaults.
                        permissions:
                          on && isEdit && row?.role === v.role
                            ? seedPermissions(v.role, row)
                            : staffRoleDefaults(v.role),
                      })
                    }
                  />
                </div>
                {v.customize ? (
                  <div className="border-t border-border/60 px-4 pb-4 pt-3">
                    <PermissionEditor
                      role={v.role}
                      disabled={isSaving}
                      values={v.permissions}
                      onChange={(permissions) => patch({ permissions })}
                    />
                    {v.role === "WARDEN" &&
                    v.blockId !== "ALL" &&
                    (v.permissions.fee_plans_view ||
                      v.permissions.invoices_view ||
                      v.permissions.payments_view ||
                      v.permissions.refunds) ? (
                      <p className="mt-3 flex items-start gap-2 rounded-xl bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                        <Info
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        Finance permissions cover the whole property: this Warden will see the
                        finance data of students in every block, not only{" "}
                        {blocks.find((b) => b.id === v.blockId)?.name ?? "their block"}.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-3 border-t border-border/60 px-4 pb-4 pt-3">
                    <p className="flex items-start gap-2 rounded-xl bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                      <Info
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      Uses the standard {STAFF_ROLE_LABEL[v.role]} access below. Turn this on to
                      fine-tune it.
                    </p>
                    <RoleDefaultsSummary role={v.role} />
                  </div>
                )}
                {v.role === "ACCOUNTANT" ? (
                  <p className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
                    {ACCOUNTANT_IMPLICIT_ACCESS}
                  </p>
                ) : null}
              </div>
            </section>
          </div>

          <DialogFooter className="gap-2 border-t border-border bg-card px-6 py-4">
            <Button
              type="button"
              variant="ghost"
              disabled={isSaving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : isEdit ? null : (
                <Send aria-hidden="true" className="h-4 w-4" />
              )}
              {isSaving ? "Saving…" : isEdit ? "Save changes" : "Send invitation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FormSectionTitle({ id, step, title }: { id: string; step: number; title: string }) {
  return (
    <h3 id={id} className="flex items-center gap-2 text-sm font-semibold text-foreground">
      <span className="grid h-5 w-5 place-items-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
        {step}
      </span>
      {title}
    </h3>
  );
}

function Field({
  id,
  label,
  isRequired = false,
  isLocked = false,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  isRequired?: boolean;
  isLocked?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5">
        {label}
        {isRequired ? (
          <span aria-hidden="true" className="-ml-1 text-destructive">
            *
          </span>
        ) : null}
        {isLocked ? <Lock className="h-3 w-3 text-muted-foreground" aria-label="Locked" /> : null}
      </Label>
      {children}
      {hint && !error ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
    </div>
  );
}

function Locked({ id, value }: { id: string; value: string }) {
  return (
    <div
      id={id}
      aria-readonly="true"
      className="flex h-10 items-center truncate rounded-xl border border-dashed border-border bg-muted/40 px-3 text-sm text-muted-foreground"
    >
      <span className="truncate">{value}</span>
    </div>
  );
}
