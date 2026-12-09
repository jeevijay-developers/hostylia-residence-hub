import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Download, RotateCw } from "lucide-react";
import QRCode from "qrcode";

import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { reissueGatePassQrToken } from "@/lib/operations.functions";
import { cn } from "@/lib/utils";
import { GatePassManualCode } from "./GatePassManualCode";
import { randomHex, sha256Hex, type GatePassRow } from "./gate-pass-status";

/**
 * Issues a fresh token + QR from the backend (works from any device once
 * logged in). reissueGatePassQrToken ROTATES the stored hash, invalidating any
 * QR shown before — so this runs only here, on the details page, and
 * staleTime/gcTime: Infinity keeps it to once per (pass, page load).
 * Mount only when the student can write and the pass is APPROVED / ACTIVE.
 * Once GPM1 is live the same call also returns the pass's manual code (issued
 * and rotated together with the QR); before that `manualCode` is null.
 */
function useGatePassQr(passId: string) {
  const reissue = useServerFn(reissueGatePassQrToken);
  return useQuery({
    queryKey: ["gate-pass-qr", passId],
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () => {
      const token = randomHex(24);
      const hash = await sha256Hex(token);
      const issued = await reissue({ data: { pass_id: passId, qr_token_hash: hash } });
      const dataUrl = await QRCode.toDataURL(JSON.stringify({ id: passId, t: token }), {
        width: 512,
        margin: 2,
      });
      return { dataUrl, token, manualCode: issued.manual_code };
    },
  });
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function GatePassQrCard({ pass }: { pass: GatePassRow }) {
  const qrQ = useGatePassQr(pass.id);
  const fileStem = (pass.pass_number || pass.id.slice(0, 8)).replace(/[^A-Za-z0-9_-]/g, "-");

  return (
    <section aria-labelledby="gp-qr-heading" className={cn(softCardClasses, "overflow-hidden p-2")}>
      {/* Row layout (QR | dashed divider | text) as in the mockup on normal phones;
          stacks only below 380px, where the text column would be too narrow. */}
      <div className="flex flex-col items-center gap-4 rounded-xl bg-primary/5 p-4 min-[380px]:flex-row min-[380px]:gap-3 min-[380px]:p-3 sm:gap-5 sm:p-5">
        {/* QR codes need a light quiet zone to scan, so this tile stays white in dark mode.
            Only the error state (no QR to scan) drops to a dark surface in dark mode, where
            the brightened destructive icon would otherwise sit at under 3:1 on white. */}
        <div
          className={cn(
            "grid h-40 w-40 shrink-0 place-items-center rounded-2xl bg-white p-2.5 shadow-sm min-[380px]:h-32 min-[380px]:w-32 sm:h-40 sm:w-40 sm:p-3",
            !qrQ.isLoading && !qrQ.data && "dark:bg-muted",
          )}
        >
          {qrQ.isLoading ? (
            <Skeleton className="h-full w-full rounded-lg" aria-label="Preparing QR" />
          ) : qrQ.data ? (
            <img
              src={qrQ.data.dataUrl}
              alt={`Gate pass QR for ${pass.pass_number || "this pass"}`}
              className="h-full w-full rounded-lg"
            />
          ) : (
            <AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" />
          )}
        </div>

        <span
          aria-hidden="true"
          className="hidden self-stretch border-l border-dashed border-border min-[380px]:block"
        />

        <div className="min-w-0 flex-1 text-center min-[380px]:text-left">
          <h2
            id="gp-qr-heading"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Gate Pass QR
          </h2>
          {qrQ.isError ? (
            <div role="alert" className="mt-1 space-y-3">
              <p className="text-sm text-destructive">Could not load the QR.</p>
              <Button
                type="button"
                variant="outline"
                className="rounded-xl"
                onClick={() => void qrQ.refetch()}
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
            </div>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                {qrQ.isLoading
                  ? "Preparing your QR…"
                  : "Show this QR at the hostel gate for exit and entry."}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-3 rounded-xl px-3 sm:mt-4 sm:px-4"
                disabled={!qrQ.data}
                onClick={() => {
                  if (qrQ.data) downloadDataUrl(qrQ.data.dataUrl, `gate-pass-${fileStem}.png`);
                }}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download Pass
              </Button>
              <p className="mt-3 text-xs text-muted-foreground">
                {qrQ.data?.manualCode
                  ? "A new QR and manual code are issued each time this page is freshly opened, and older ones (including downloads) stop working."
                  : "A new QR is issued each time this page is freshly opened, and older ones (including downloads) stop working."}
              </p>
            </>
          )}
        </div>
      </div>

      {qrQ.data?.manualCode && pass.pass_number ? (
        <GatePassManualCode passNumber={pass.pass_number} manualCode={qrQ.data.manualCode} />
      ) : null}
    </section>
  );
}
