import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleCheck,
  CircleX,
  Clock,
  FileText,
  LogIn,
  LogOut,
  MapPin,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { TonePill, type StudentTone } from "@/components/student/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  formatGateLongDateTime,
  passStatusMeta,
  roomOf,
  type PassWithStudent,
} from "./gate-format";
import { GateQueryError } from "./GateListStates";

type ApprovalStep = "APPROVED" | "REJECTED" | "PENDING";

const STEP_META: Record<ApprovalStep, { label: string; tone: StudentTone; icon: LucideIcon }> = {
  APPROVED: { label: "Approved", tone: "success", icon: CircleCheck },
  REJECTED: { label: "Rejected", tone: "danger", icon: CircleX },
  PENDING: { label: "Pending", tone: "muted", icon: Clock },
};

/** A gate pass's details: reason, window, approval chain and the approval history. */
export function ApprovalDetailsDialog({
  pass,
  onOpenChange,
}: {
  pass: PassWithStudent;
  onOpenChange: (open: boolean) => void;
}) {
  const historyQ = useQuery({
    queryKey: ["gate-pass-approvals", pass.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_pass_approvals")
        .select("id, approver_type, approver_user_id, decision, reason, created_at")
        .eq("gate_pass_id", pass.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      const approverIds = Array.from(new Set((data ?? []).map((h) => h.approver_user_id)));
      const names = new Map<string, string>();
      if (approverIds.length) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", approverIds);
        for (const pr of profiles ?? []) names.set(pr.id, pr.full_name);
      }
      return (data ?? []).map((h) => ({
        ...h,
        approverName: names.get(h.approver_user_id) ?? null,
      }));
    },
  });

  const parentStep: ApprovalStep | null = pass.requires_parent_approval
    ? pass.parent_approved_at
      ? "APPROVED"
      : pass.status === "REJECTED" && !pass.warden_approved_at
        ? "REJECTED"
        : "PENDING"
    : null;
  const wardenStep: ApprovalStep = pass.warden_approved_at
    ? "APPROVED"
    : pass.status === "REJECTED"
      ? "REJECTED"
      : "PENDING";

  const status = passStatusMeta(pass.status);
  const room = roomOf(pass.students?.allocations);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader className="space-y-2 text-left">
          <DialogTitle className="font-mono text-base">{pass.pass_number}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
              <UserRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {pass.students?.full_name ?? "Student"}
              {room ? <span className="text-muted-foreground">· Room {room}</span> : null}
            </span>
            <TonePill tone={status.tone} icon={status.icon}>
              {status.label}
            </TonePill>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <dl className="space-y-2.5 rounded-xl border border-border/70 p-3">
            <DetailRow icon={FileText} label="Reason" value={pass.reason} />
            {pass.destination ? (
              <DetailRow icon={MapPin} label="Destination" value={pass.destination} />
            ) : null}
            <DetailRow icon={LogOut} label="Out" value={formatGateLongDateTime(pass.out_at)} />
            <DetailRow
              icon={LogIn}
              label="Expected in"
              value={formatGateLongDateTime(pass.expected_in_at)}
            />
          </dl>

          <section className="space-y-2" aria-labelledby="gate-approval-chain">
            <h3 id="gate-approval-chain" className="text-xs font-medium text-muted-foreground">
              Approval chain
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {parentStep ? (
                <>
                  <StepPill label="Parent" state={parentStep} />
                  <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </>
              ) : null}
              <StepPill label="Warden" state={wardenStep} />
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="gate-approval-history">
            <h3 id="gate-approval-history" className="text-xs font-medium text-muted-foreground">
              History
            </h3>
            {historyQ.isLoading ? <Skeleton className="h-16 w-full rounded-xl" /> : null}
            {!historyQ.isLoading && historyQ.error ? (
              <GateQueryError
                error={historyQ.error}
                title="Couldn't load the approval history"
                onRetry={() => void historyQ.refetch()}
                isRetrying={historyQ.isFetching}
              />
            ) : null}
            {!historyQ.isLoading && !historyQ.error && (historyQ.data ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No approval activity yet.</p>
            ) : null}
            {!historyQ.isLoading && !historyQ.error && (historyQ.data ?? []).length > 0 ? (
              <ol className="space-y-2">
                {(historyQ.data ?? []).map((h) => {
                  const isApproved = h.decision === "APPROVED";
                  return (
                    <li key={h.id} className="rounded-xl border border-border/70 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {h.approverName ?? h.approver_type}
                        </span>
                        <TonePill
                          tone={isApproved ? "success" : "danger"}
                          icon={isApproved ? CircleCheck : CircleX}
                        >
                          {isApproved ? "Approved" : "Rejected"}
                        </TonePill>
                      </div>
                      {h.reason ? (
                        <p className="mt-1 text-muted-foreground">Reason: {h.reason}</p>
                      ) : null}
                      <p className="mt-1 text-muted-foreground tabular-nums">
                        {formatGateLongDateTime(h.created_at)}
                      </p>
                    </li>
                  );
                })}
              </ol>
            ) : null}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="break-words text-foreground">{value}</dd>
      </div>
    </div>
  );
}

function StepPill({ label, state }: { label: string; state: ApprovalStep }) {
  const meta = STEP_META[state];
  return (
    <TonePill tone={meta.tone} icon={meta.icon}>
      {label}: {meta.label}
    </TonePill>
  );
}
