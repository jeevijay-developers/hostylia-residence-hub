import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { History, Loader2, RotateCw, Send } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { RefundStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { FinanceCardTitle } from "@/components/hostel/finance/FinancePageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatInr } from "@/lib/finance";
import { processRefund, syncRefundStatus } from "@/lib/finance.functions";
import { fullDate } from "@/lib/property-finance";
import { getErrorMessage } from "@/lib/utils";

const STATUS_FILTERS = [
  "ALL",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

const STATUS_LABEL: Record<StatusFilter, string> = {
  ALL: "All statuses",
  PENDING_APPROVAL: "Awaiting approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  PROCESSING: "Processing",
  COMPLETED: "Completed",
  FAILED: "Failed",
};

// Max gateway attempts — mirrors fn_start_refund_processing.
const MAX_GATEWAY_ATTEMPTS = 5;

// The gateway columns (migration 20261109090000) are not in the generated types yet, so this
// query is typed by hand and every row is validated with Zod.
const refundRowSchema = z.object({
  id: z.string(),
  refund_number: z.string(),
  amount_paise: z.number(),
  reason: z.string(),
  status: z.string(),
  decision_reason: z.string().nullable(),
  initiated_at: z.string(),
  approved_at: z.string().nullable(),
  provider_refund_ref: z.string().nullable().optional(),
  provider_status: z.string().nullable().optional(),
  attempt_count: z.number().optional(),
  last_error: z.string().nullable().optional(),
  failure_reason: z.string().nullable().optional(),
  student_id: z.string(),
  students: z.object({ full_name: z.string(), admission_number: z.string().nullable() }).nullable(),
  payments: z.object({ provider: z.string().nullable() }).nullable(),
});
type RefundRow = z.infer<typeof refundRowSchema>;

interface RefundQuery extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  select(columns: string): RefundQuery;
  eq(column: string, value: string): RefundQuery;
  order(column: string, opts: { ascending: boolean }): RefundQuery;
  limit(n: number): RefundQuery;
}

/**
 * Refund status / history for a property (latest 100). With `canProcess`
 * (Accountant / Admin) it also carries an approved gateway refund through to
 * completion: gateway payments are sent to the gateway and COMPLETED only when
 * the gateway confirms. Offline (cash / cheque / bank transfer) refunds have no
 * in-app completion action here — they stay APPROVED until completed another way.
 */
export function RefundHistoryPanel({
  propertyId,
  canProcess = false,
}: {
  propertyId: string;
  canProcess?: boolean;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["refunds", propertyId],
    queryFn: async () => {
      const { data, error } = await (supabase.from("refunds" as never) as unknown as RefundQuery)
        .select(
          "id, refund_number, amount_paise, reason, status, decision_reason, initiated_at, approved_at, provider_refund_ref, provider_status, attempt_count, last_error, failure_reason, student_id, students(full_name, admission_number), payments(provider)",
        )
        .eq("property_id", propertyId)
        .order("initiated_at", { ascending: false })
        .limit(100);
      if (error) throw new Error(error.message);
      return z.array(refundRowSchema).parse(data ?? []);
    },
    // A PROCESSING gateway refund can be confirmed by webhook at any time.
    refetchInterval: (query) =>
      (query.state.data as RefundRow[] | undefined)?.some((r) => r.status === "PROCESSING")
        ? 30_000
        : false,
  });

  const processFn = useServerFn(processRefund);
  const syncFn = useServerFn(syncRefundStatus);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["refunds"] });
    qc.invalidateQueries({ queryKey: ["invoices"] });
  };
  const report = (res: { state?: string; message?: string }) => {
    if (res.state === "COMPLETED") toast.success("Refund completed — confirmed by the gateway");
    else if (res.state === "FAILED")
      toast.error(res.message ?? "The gateway could not process this refund");
    else toast.info(res.message ?? "Refund is being processed by the gateway");
    refresh();
  };
  const processMut = useMutation({
    mutationFn: (id: string) => processFn({ data: { refund_id: id } }),
    onSuccess: report,
    onError: (e) => {
      toast.error(getErrorMessage(e, "Could not process the refund"));
      refresh();
    },
  });
  const syncMut = useMutation({
    mutationFn: (id: string) => syncFn({ data: { refund_id: id } }),
    onSuccess: report,
    onError: (e) => toast.error(getErrorMessage(e, "Could not check the refund status")),
  });
  const busy = processMut.isPending || syncMut.isPending;
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const filtered = (q.data ?? []).filter(
    (r) => statusFilter === "ALL" || r.status === statusFilter,
  );

  return (
    <Card className="min-w-0 rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <FinanceCardTitle
          icon={History}
          title="Refund history"
          count={q.data ? filtered.length : null}
          description="Latest refund requests and where each one stands"
        />
        <Select
          value={statusFilter}
          onValueChange={(v) => setStatusFilter(STATUS_FILTERS.find((s) => s === v) ?? "ALL")}
        >
          <SelectTrigger className="h-10 rounded-xl sm:w-48" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_FILTERS.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : q.isError ? (
          <div className="py-8 text-center" role="alert">
            <p className="text-sm text-muted-foreground">
              {getErrorMessage(q.error, "Couldn’t load refund history.")}
            </p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}>
              Try again
            </Button>
          </div>
        ) : !filtered.length ? (
          <div className="flex flex-col items-center py-10 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <History className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              {q.data?.length ? "No refunds with this status" : "No refund requests yet"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {q.data?.length
                ? "Try a different status."
                : "Refund requests for this property will appear here."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Refund</TableHead>
                  <TableHead>Resident</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Requested</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  {canProcess ? (
                    <TableHead className="w-[1%] text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => (
                  <RefundTableRow
                    key={r.id}
                    r={r}
                    canProcess={canProcess}
                    busy={busy}
                    processingId={processMut.isPending ? processMut.variables : undefined}
                    syncingId={syncMut.isPending ? syncMut.variables : undefined}
                    onProcess={(id) => processMut.mutate(id)}
                    onSync={(id) => syncMut.mutate(id)}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RefundTableRow({
  r,
  canProcess,
  busy,
  processingId,
  syncingId,
  onProcess,
  onSync,
}: {
  r: RefundRow;
  canProcess: boolean;
  busy: boolean;
  processingId?: string;
  syncingId?: string;
  onProcess: (id: string) => void;
  onSync: (id: string) => void;
}) {
  const viaGateway = r.payments?.provider === "razorpay";
  const attempts = r.attempt_count ?? 0;
  const canRetry = r.status === "FAILED" && viaGateway && attempts < MAX_GATEWAY_ATTEMPTS;
  const gatewayNote =
    r.status === "PROCESSING" && viaGateway
      ? r.provider_refund_ref
        ? `Waiting for the gateway (${r.provider_refund_ref})`
        : "Sent to the gateway — no confirmation yet"
      : r.status === "COMPLETED" && r.provider_refund_ref
        ? `Ref ${r.provider_refund_ref}`
        : null;
  const errorNote =
    r.status === "FAILED" || r.status === "PROCESSING" ? (r.failure_reason ?? r.last_error) : null;

  return (
    <TableRow>
      <TableCell className="whitespace-nowrap font-mono text-xs font-medium text-foreground">
        {r.refund_number}
      </TableCell>
      <TableCell>
        <ResidentAvatar id={r.student_id} name={r.students?.full_name ?? "Unknown resident"} />
      </TableCell>
      <TableCell className="max-w-[260px]">
        <span className="block truncate text-foreground" title={r.reason}>
          {r.reason}
        </span>
        {r.decision_reason ? (
          <span className="block truncate text-xs text-muted-foreground" title={r.decision_reason}>
            Decision: {r.decision_reason}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {fullDate(r.initiated_at)}
        {r.approved_at ? (
          <span className="block text-xs">Decided {fullDate(r.approved_at)}</span>
        ) : null}
      </TableCell>
      <TableCell className="max-w-[220px]">
        <RefundStatusPill status={r.status} />
        {gatewayNote ? (
          <span className="mt-1 block truncate text-xs text-muted-foreground" title={gatewayNote}>
            {gatewayNote}
          </span>
        ) : null}
        {errorNote ? (
          <span className="mt-1 block truncate text-xs text-destructive" title={errorNote}>
            {errorNote}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
        {formatInr(r.amount_paise)}
      </TableCell>
      {canProcess ? (
        <TableCell>
          {viaGateway ? (
            <div className="flex items-center justify-end gap-1.5">
              {r.status === "APPROVED" ? (
                <Button
                  size="sm"
                  className="h-8 rounded-lg"
                  disabled={busy}
                  onClick={() => onProcess(r.id)}
                >
                  {processingId === r.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Process
                </Button>
              ) : null}
              {r.status === "PROCESSING" ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-lg"
                    disabled={busy}
                    onClick={() => onSync(r.id)}
                  >
                    {syncingId === r.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Check status
                  </Button>
                  {!r.provider_refund_ref ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 rounded-lg"
                      disabled={busy}
                      onClick={() => onProcess(r.id)}
                    >
                      Retry
                    </Button>
                  ) : null}
                </>
              ) : null}
              {canRetry ? (
                <Button
                  size="sm"
                  className="h-8 rounded-lg"
                  disabled={busy}
                  onClick={() => onProcess(r.id)}
                >
                  Retry ({attempts}/{MAX_GATEWAY_ATTEMPTS})
                </Button>
              ) : null}
            </div>
          ) : null}
        </TableCell>
      ) : null}
    </TableRow>
  );
}
