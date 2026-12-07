import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mail, Pencil, Phone, Star, Users } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { displayIndianPhone } from "@/schemas/auth";
import { GuardianPhoneEditDialog } from "@/components/students/GuardianPhoneEditDialog";
import { toneClasses } from "@/lib/utils";

export interface GuardianAddress {
  line1?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

export interface StudentGuardianRow {
  guardian_id: string;
  relationship: string | null;
  is_primary: boolean;
  guardian: {
    id: string;
    full_name: string;
    phone: string;
    email: string | null;
    occupation: string | null;
    address: GuardianAddress | null;
  } | null;
}

export async function fetchStudentGuardians(studentId: string): Promise<StudentGuardianRow[]> {
  const { data, error } = await supabase
    .from("student_guardians")
    .select(
      "guardian_id, relationship, is_primary, guardian:guardians(id, full_name, phone, email, occupation, address)",
    )
    .eq("student_id", studentId)
    .is("unlinked_at", null)
    .order("is_primary", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as StudentGuardianRow[];
}

function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (
    parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")
  ).toUpperCase();
}

/** "FATHER" / "father" → "Father"; missing → "Guardian". */
function relationshipLabel(rel: string | null): string {
  if (!rel) return "Guardian";
  const v = rel.replace(/_/g, " ").toLowerCase();
  return v.charAt(0).toUpperCase() + v.slice(1);
}

interface GuardianCardProps {
  studentId: string;
  /** Hostel Admin = VCED, Warden = VE (assigned property/block only) per PRD 7. */
  canEdit: boolean;
}

export function GuardianCard({ studentId, canEdit }: GuardianCardProps) {
  const [editing, setEditing] = useState<StudentGuardianRow | null>(null);

  const guardiansQ = useQuery({
    queryKey: ["student-guardians", studentId],
    queryFn: () => fetchStudentGuardians(studentId),
  });

  return (
    <Card className="overflow-hidden rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <Users className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          Guardian / Parent
        </CardTitle>
        {(guardiansQ.data ?? []).length > 0 ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
            {(guardiansQ.data ?? []).length} linked
          </span>
        ) : null}
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-1">
        {guardiansQ.isLoading && <Skeleton className="h-16 w-full rounded-xl" />}
        {!guardiansQ.isLoading && guardiansQ.isError && (
          <p className="text-sm text-destructive">Couldn't load guardian details.</p>
        )}
        {!guardiansQ.isLoading && !guardiansQ.isError && (guardiansQ.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">No guardian linked yet.</p>
        )}
        {(guardiansQ.data ?? []).map((row) => (
          <div
            key={row.guardian_id}
            className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/20 p-3.5"
          >
            <span
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${toneClasses.primary}`}
              aria-hidden="true"
            >
              {initials(row.guardian?.full_name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="truncate text-sm font-semibold text-foreground">
                  {row.guardian?.full_name ?? "—"}
                </p>
                {row.is_primary && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${toneClasses.info}`}
                  >
                    <Star className="h-3 w-3" aria-hidden="true" /> Primary
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {relationshipLabel(row.relationship)}
                {row.guardian?.occupation ? ` · ${row.guardian.occupation}` : ""}
              </p>
              <div className="mt-2 flex flex-col gap-1 text-sm text-foreground">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Phone
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  {row.guardian?.phone ? (
                    displayIndianPhone(row.guardian.phone)
                  ) : (
                    <span className="text-muted-foreground">No phone</span>
                  )}
                </span>
                {row.guardian?.email ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Mail
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{row.guardian.email}</span>
                  </span>
                ) : null}
              </div>
            </div>
            {canEdit && row.guardian && (
              <Button
                size="icon"
                variant="ghost"
                className="h-9 w-9 shrink-0 rounded-full"
                title="Edit phone"
                aria-label={`Edit ${row.guardian.full_name}'s phone`}
                onClick={() => setEditing(row)}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
      </CardContent>

      {editing && editing.guardian && (
        <GuardianPhoneEditDialog
          open
          onOpenChange={(open) => !open && setEditing(null)}
          studentId={studentId}
          guardian={editing.guardian}
        />
      )}
    </Card>
  );
}
