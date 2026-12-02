import { Ban, Check, CircleCheck, Clock, Plus, ShieldCheck, Wallet, X } from "lucide-react";

import {
  ACCESS_VERBS,
  ACCESS_VERB_LABEL,
  accessKeys,
  buildPermissionCategories,
  staffStatus,
  type AccessRow,
  type AccessSection,
  type AccessVerb,
  type StaffPermissions,
  type StaffRow,
} from "@/components/admin/staff/staff-permissions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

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
 * The Add / Edit staff permission editor: areas (Residents & rooms, Daily operations, Finance,
 * Reports), one row per module with only the actions that really exist as toggles, a count of
 * what is allowed, and one-click presets. Turning on Add / Edit / Delete also turns on View for
 * that module, and turning View off turns its other actions off — a grant without View is never
 * usable, so the editor never produces one.
 */
export function PermissionEditor({
  sections,
  values,
  defaults,
  onChange,
  disabled,
}: {
  sections: AccessSection[];
  values: StaffPermissions;
  /** The role's standard access (the "Role defaults" preset). */
  defaults: StaffPermissions;
  onChange: (next: StaffPermissions) => void;
  disabled?: boolean;
}) {
  const keys = accessKeys(sections);
  const allowed = keys.filter((k) => values[k]).length;

  const apply = (pick: (row: AccessRow, verb: AccessVerb) => boolean) => {
    const next = { ...values };
    for (const s of sections) {
      for (const row of s.rows) {
        for (const verb of ACCESS_VERBS) {
          const ks = row.verbs[verb];
          if (!ks) continue;
          const on = pick(row, verb);
          for (const k of ks) next[k] = on;
        }
      }
    }
    onChange(next);
  };

  const toggle = (row: AccessRow, verb: AccessVerb, on: boolean) => {
    const next = { ...values };
    const set = (v: AccessVerb, value: boolean) => {
      for (const k of row.verbs[v] ?? []) next[k] = value;
    };
    set(verb, on);
    const viewKeys = row.verbs.view;
    if (viewKeys && verb !== "view" && on) set("view", true);
    if (viewKeys && verb === "view" && !on) {
      for (const v of ACCESS_VERBS) if (v !== "view") set(v, false);
    }
    onChange(next);
  };

  const presets: { label: string; pick: (row: AccessRow, verb: AccessVerb) => boolean }[] = [
    {
      label: "Role defaults",
      pick: (row, verb) => (row.verbs[verb] ?? []).every((k) => defaults[k] === true),
    },
    { label: "View only", pick: (_row, verb) => verb === "view" },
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
        const sectionKeys = accessKeys([section]);
        const sectionOn = sectionKeys.filter((k) => values[k]).length;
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
                  const allOn = sectionOn === sectionKeys.length;
                  const next = { ...values };
                  for (const k of sectionKeys) next[k] = !allOn;
                  onChange(next);
                }}
              >
                {sectionOn === sectionKeys.length ? "Clear all" : "Allow all"}
              </button>
            </div>
            <ul className="divide-y divide-border/60 rounded-xl border border-border/80">
              {section.rows.map((row) => {
                const Icon = row.icon;
                return (
                  <li
                    key={row.id}
                    className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{row.label}</p>
                        {row.helper ? (
                          <p className="text-xs leading-snug text-muted-foreground">{row.helper}</p>
                        ) : null}
                      </div>
                    </div>
                    <div
                      className="flex shrink-0 flex-wrap gap-1.5 pl-9 sm:pl-0"
                      role="group"
                      aria-label={`${row.label} permissions`}
                    >
                      {ACCESS_VERBS.map((verb) => {
                        const ks = row.verbs[verb];
                        if (!ks) return null;
                        const on = ks.every((k) => values[k] === true);
                        const label = row.verbLabels?.[verb] ?? ACCESS_VERB_LABEL[verb];
                        return (
                          <button
                            key={verb}
                            type="button"
                            aria-pressed={on}
                            aria-label={`${row.label}: ${label}`}
                            disabled={disabled}
                            onClick={() => toggle(row, verb, !on)}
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
                            {label}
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

/** Read-only summary of what a staff member can do, shown when a table row is expanded. */
export function FeatureAccessPanel({ row }: { row: StaffRow }) {
  const cats = buildPermissionCategories(row);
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
                <li key={entry.label} className="flex items-center gap-2 text-xs">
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
