import { Ban, Check, CircleCheck, Clock, Plus, ShieldCheck, Wallet, X } from "lucide-react";

import {
  buildPermissionCategories,
  isStaffRole,
  permissionSummary,
  staffModuleIcon,
  staffStatus,
  type StaffRow,
} from "@/components/admin/staff/staff-permissions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ACCOUNTANT_IMPLICIT_ACCESS,
  STAFF_PERMISSION_CATALOG,
  staffPermissionDef,
  staffPermissionKeys,
  staffRoleDefaults,
  type StaffPermissionDef,
  type StaffPermissionKey,
  type StaffPermissionModule,
  type StaffRole,
} from "@/schemas/staff-permissions";

const STATUS_PILL = {
  ACTIVE: { label: "Active", icon: CircleCheck, className: "bg-success/10 text-success" },
  INVITED: { label: "Invited", icon: Clock, className: "bg-warning/10 text-warning" },
  REVOKED: { label: "Revoked", icon: Ban, className: "bg-muted text-muted-foreground" },
} as const;

/** Staff status, icon + colour + text. */
export function StaffStatusPill({ row }: { row: Pick<StaffRow, "is_active" | "revoked_at"> }) {
  const meta = STATUS_PILL[staffStatus(row)];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        meta.className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

/** Staff role, icon + text. */
export function StaffRolePill({ role }: { role: string }) {
  const isWarden = role === "WARDEN";
  const Icon = isWarden ? ShieldCheck : Wallet;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {isWarden ? "Warden" : role === "ACCOUNTANT" ? "Accountant" : role}
    </span>
  );
}

/**
 * The Add / Edit staff permission editor, built only from the role's catalog section of
 * src/schemas/staff-permissions.ts (a Warden sees operations plus the optional Cash collection pair,
 * an Accountant sees finance): one row per module with only the actions that really exist as toggles,
 * a count of what is allowed among exactly those toggles, and one-click presets. Turning on Add / Edit / Delete also turns on View for that
 * module, and turning View off turns its other actions off — a grant without View is never usable, so
 * the editor never produces one. The same coupling covers a key's `requires` (Warden Cash collection:
 * turning "Collect" on also turns "View dues" on, turning "View dues" off turns "Collect" off), so the
 * editor can never build a bag the database refuses (hint STAFF_PERMISSION_REQUIRES_KEY). The "View
 * only" preset skips a key another key requires (the Warden's "View dues"), so it never quietly opens
 * dues to a Warden; Full access / Allow all switch the whole pair on together, which is valid.
 */
export function PermissionEditor({
  role,
  values,
  onChange,
  disabled,
}: {
  role: StaffRole;
  /** Every catalog key of the role with its value. */
  values: Record<StaffPermissionKey, boolean>;
  onChange: (next: Record<StaffPermissionKey, boolean>) => void;
  disabled?: boolean;
}) {
  const sections = STAFF_PERMISSION_CATALOG[role];
  const keys = staffPermissionKeys(role);
  const allowed = keys.filter((k) => values[k]).length;
  const defs = keys.flatMap((k) => {
    const def = staffPermissionDef(role, k);
    return def ? [def] : [];
  });
  /** Keys some other key of the role needs (the Warden's "View dues"). */
  const requiredKeys = new Set(defs.flatMap((d) => (d.requires ? [d.requires] : [])));

  /** A key whose required key is off is turned off too — never emit a bag the database refuses. */
  const withRequirements = (next: Record<StaffPermissionKey, boolean>) => {
    for (const def of defs) {
      if (def.requires && next[def.key] && !next[def.requires]) next[def.key] = false;
    }
    return next;
  };

  const apply = (pick: (def: StaffPermissionDef) => boolean) => {
    const next = { ...values };
    for (const def of defs) next[def.key] = pick(def);
    onChange(withRequirements(next));
  };

  const toggle = (mod: StaffPermissionModule, def: StaffPermissionDef, on: boolean) => {
    const next = { ...values, [def.key]: on };
    const view = mod.permissions.find((p) => p.verb === "view");
    if (view && def.verb !== "view" && on) next[view.key] = true;
    if (view && def.verb === "view" && !on) {
      for (const p of mod.permissions) next[p.key] = false;
    }
    if (def.requires && on) next[def.requires] = true;
    onChange(withRequirements(next));
  };

  const presets: { label: string; pick: (def: StaffPermissionDef) => boolean }[] = [
    { label: "Role defaults", pick: (def) => def.defaultAllowed },
    { label: "View only", pick: (def) => def.verb === "view" && !requiredKeys.has(def.key) },
    { label: "Full access", pick: () => true },
    { label: "None", pick: () => false },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          <span className="font-semibold tabular-nums text-foreground">{allowed}</span> of{" "}
          <span className="tabular-nums">{keys.length}</span> actions allowed
        </p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick presets">
          {presets.map((p) => (
            <Button
              key={p.label}
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-full px-2.5 text-xs"
              disabled={disabled}
              onClick={() => apply(p.pick)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>

      {sections.map((section) => {
        const sectionKeys = section.modules.flatMap((m) => m.permissions.map((p) => p.key));
        const sectionOn = sectionKeys.filter((k) => values[k]).length;
        const allOn = sectionOn === sectionKeys.length;
        return (
          <section key={section.id} aria-labelledby={`perm-${section.id}`} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4
                id={`perm-${section.id}`}
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                {section.label}
                <span className="ml-1.5 font-normal normal-case tracking-normal tabular-nums">
                  · {sectionOn}/{sectionKeys.length}
                </span>
              </h4>
              <button
                type="button"
                disabled={disabled}
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                onClick={() => {
                  const next = { ...values };
                  for (const k of sectionKeys) next[k] = !allOn;
                  onChange(withRequirements(next));
                }}
              >
                {allOn ? "Clear all" : "Allow all"}
              </button>
            </div>
            <ul className="divide-y divide-border/60 rounded-xl border border-border/80">
              {section.modules.map((mod) => {
                const Icon = staffModuleIcon(mod.id);
                return (
                  <li
                    key={mod.id}
                    className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{mod.label}</p>
                        {mod.description ? (
                          <p className="text-xs leading-snug text-muted-foreground">
                            {mod.description}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div
                      className="flex shrink-0 flex-wrap gap-1.5 pl-9 sm:pl-0"
                      role="group"
                      aria-label={`${mod.label} permissions`}
                    >
                      {mod.permissions.map((def) => {
                        const on = values[def.key] === true;
                        return (
                          <button
                            key={def.key}
                            type="button"
                            aria-pressed={on}
                            aria-label={`${mod.label}: ${def.action}`}
                            title={def.label}
                            disabled={disabled}
                            onClick={() => toggle(mod, def, !on)}
                            className={cn(
                              "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                              "disabled:cursor-not-allowed disabled:opacity-50",
                              on
                                ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                                : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground",
                            )}
                          >
                            {on ? (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Plus className="h-3 w-3" aria-hidden="true" />
                            )}
                            {def.action}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Read-only list of the role defaults, shown while "Customize permissions" is off so the Admin sees
 * exactly what the standard access is (and the same "N of M" the editor would show).
 */
export function RoleDefaultsSummary({ role }: { role: StaffRole }) {
  const defaults = staffRoleDefaults(role);
  const keys = staffPermissionKeys(role);
  const allowed = keys.filter((k) => defaults[k]).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold tabular-nums text-foreground">{allowed}</span> of{" "}
        <span className="tabular-nums">{keys.length}</span> actions allowed by default
      </p>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {keys.map((key) => {
          const def = staffPermissionDef(role, key);
          if (!def) return null;
          const on = defaults[key];
          return (
            <li key={key} className="flex items-center gap-2 text-xs">
              {on ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <X className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span className={cn("min-w-0", on ? "text-foreground" : "text-muted-foreground")}>
                {def.label}
              </span>
              <span className="sr-only">{on ? "allowed" : "not allowed"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Read-only summary of what a staff member can do, shown when a table row is expanded. */
export function FeatureAccessPanel({ row }: { row: StaffRow }) {
  const cats = buildPermissionCategories(row);
  const summary = permissionSummary(row);
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {summary.customised ? "Customised access" : "Standard access for this role"} —{" "}
        <span className="font-semibold tabular-nums text-foreground">{summary.allowed}</span> of{" "}
        <span className="tabular-nums">{summary.total}</span> actions allowed.
        {isStaffRole(row.role) && row.role === "ACCOUNTANT" ? ` ${ACCOUNTANT_IMPLICIT_ACCESS}` : ""}
      </p>
      <FeatureAccessGrid cats={cats} />
    </div>
  );
}

function FeatureAccessGrid({ cats }: { cats: ReturnType<typeof buildPermissionCategories> }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cats.map((cat) => {
        const Icon = cat.icon;
        return (
          <div key={cat.id} className="space-y-2">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
              {cat.label}
            </p>
            <ul className="space-y-1.5">
              {cat.entries.map((entry) => (
                <li key={entry.key} className="flex items-center gap-2 text-xs">
                  {entry.granted ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                  ) : (
                    <X className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span
                    className={cn(
                      "min-w-0 flex-1",
                      entry.granted ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {entry.label}
                  </span>
                  <span className="sr-only">{entry.granted ? "allowed" : "not allowed"}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
