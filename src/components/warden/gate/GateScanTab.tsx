import { KeyRound, Loader2, LogIn, LogOut, QrCode, Users } from "lucide-react";

import { CameraQrScanner } from "@/components/gate/CameraQrScanner";
import {
  IconTile,
  SectionTitle,
  TonePill,
  softCardClasses,
  toneSoftClasses,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  avatarToneAt,
  formatGateClock,
  formatGateDateTime,
  initialsOf,
  roomOf,
  type PassWithStudent,
} from "./gate-format";
import { GateEmptyState, GateQueryError, GateSkeletonList } from "./GateListStates";

export interface GateScanTabProps {
  direction: "IN" | "OUT";
  onDirectionChange: (direction: "IN" | "OUT") => void;
  /** Camera result: runs the same scanGatePass mutation as the manual form. */
  onDetected: (payload: { pass_id: string; token: string }) => Promise<void>;
  passId: string;
  onPassIdChange: (value: string) => void;
  token: string;
  onTokenChange: (value: string) => void;
  /** Manual Check OUT / Check IN with the typed Pass ID + token. */
  onManualScan: (direction: "IN" | "OUT") => void;
  isScanning: boolean;
  /** Passes with status ACTIVE (students out right now). */
  outList: PassWithStudent[];
  isOutLoading: boolean;
  outError: unknown;
  isOutRefetching: boolean;
  onOutRetry: () => void;
}

/**
 * Scan tab: camera QR scanner with a manual Pass ID + token fallback, and the
 * students currently out. Two columns from lg (scanner left, list right).
 */
export function GateScanTab({
  direction,
  onDirectionChange,
  onDetected,
  passId,
  onPassIdChange,
  token,
  onTokenChange,
  onManualScan,
  isScanning,
  outList,
  isOutLoading,
  outError,
  isOutRefetching,
  onOutRetry,
}: GateScanTabProps) {
  const canSubmit = !!passId && !!token && !isScanning;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
      <section className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")} aria-labelledby="gate-scan">
        <div className="flex items-center gap-3">
          <IconTile icon={QrCode} tone="primary" size="sm" />
          <h2 id="gate-scan" className="font-display text-base font-semibold text-foreground">
            Scan a gate pass
          </h2>
        </div>

        <CameraQrScanner
          direction={direction}
          onDirectionChange={onDirectionChange}
          onDetected={onDetected}
        />

        <div className="space-y-3 rounded-xl border border-border/70 bg-muted/30 p-3 sm:p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <KeyRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Enter manually
          </p>
          <p className="text-xs text-muted-foreground">
            Paste the Pass ID and QR token shown on the student&apos;s app.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gate-pass-id" className="text-xs">
                Pass ID
              </Label>
              <Input
                id="gate-pass-id"
                placeholder="Pass ID (UUID)"
                className="h-10 rounded-xl bg-background font-mono text-sm"
                autoComplete="off"
                spellCheck={false}
                value={passId}
                onChange={(e) => onPassIdChange(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gate-pass-token" className="text-xs">
                QR token
              </Label>
              <Input
                id="gate-pass-token"
                placeholder="QR token"
                className="h-10 rounded-xl bg-background font-mono text-sm"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => onTokenChange(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              className="h-11 rounded-xl"
              onClick={() => onManualScan("OUT")}
              disabled={!canSubmit}
            >
              {isScanning ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="h-4 w-4" aria-hidden="true" />
              )}
              Check OUT
            </Button>
            <Button
              className="h-11 rounded-xl"
              variant="outline"
              onClick={() => onManualScan("IN")}
              disabled={!canSubmit}
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Check IN
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="gate-currently-out">
        <SectionTitle
          id="gate-currently-out"
          title={
            <>
              Currently out
              {!isOutLoading && !outError ? (
                <span className="ml-2 align-middle text-sm font-medium text-muted-foreground tabular-nums">
                  ({outList.length.toLocaleString("en-IN")})
                </span>
              ) : null}
            </>
          }
        />
        {isOutLoading ? (
          <GateSkeletonList rows={2} />
        ) : outError ? (
          <GateQueryError
            error={outError}
            title="Couldn't load who is out"
            onRetry={onOutRetry}
            isRetrying={isOutRefetching}
          />
        ) : outList.length === 0 ? (
          <GateEmptyState icon={Users} title="No one is currently out" />
        ) : (
          <ul className={cn(softCardClasses, "divide-y divide-border/60 overflow-hidden")}>
            {outList.map((p, i) => {
              const room = roomOf(p.students?.allocations);
              return (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-semibold",
                      toneSoftClasses[avatarToneAt(i)],
                    )}
                  >
                    {initialsOf(p.students?.full_name ?? p.pass_number)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {p.students?.full_name ?? "Student"}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">{p.pass_number}</span>
                      {room ? ` · Room ${room}` : ""}
                    </p>
                    <p className="truncate text-xs text-muted-foreground tabular-nums">
                      Out since {p.actual_out_at ? formatGateClock(p.actual_out_at) : "—"} · back by{" "}
                      {formatGateDateTime(p.expected_in_at)}
                    </p>
                  </div>
                  <TonePill tone="warning" icon={LogOut} className="shrink-0">
                    Out
                  </TonePill>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
