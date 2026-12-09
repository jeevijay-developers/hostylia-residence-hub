import { Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

/**
 * "Manual verification" block under the gate pass QR (GPM1): the pass number and the manual code
 * issued together with the QR, each copyable, for when the warden's scanner cannot read the QR.
 * The raw QR token is never shown. The code rotates with the QR (every fresh page load), so the
 * one shown here is the only valid one.
 */
export function GatePassManualCode({
  passNumber,
  manualCode,
}: {
  passNumber: string;
  manualCode: string;
}) {
  return (
    <section
      aria-labelledby="gp-manual-heading"
      className="mt-2 rounded-xl border border-border/70 bg-muted/30 p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <h3 id="gp-manual-heading" className="text-sm font-semibold text-foreground">
          Manual verification
        </h3>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Show this to the warden if the QR cannot be scanned.
      </p>
      {/* From lg the pass sits in the 18-24rem side column: one value per row there. */}
      <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        <CopyableValue label="Pass number" value={passNumber} copiedLabel="Pass number" />
        <CopyableValue label="Manual code" value={manualCode} copiedLabel="Manual code" />
      </dl>
    </section>
  );
}

function CopyableValue({
  label,
  value,
  copiedLabel,
}: {
  label: string;
  value: string;
  copiedLabel: string;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${copiedLabel} copied`);
    } catch {
      toast.error(`Couldn't copy the ${copiedLabel.toLowerCase()}`);
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border/60 bg-background px-3 py-2">
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="truncate font-mono text-base font-semibold tracking-wider text-foreground select-all">
          {value}
        </dd>
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-9 w-9 shrink-0 rounded-lg text-primary"
        onClick={() => void copy()}
        aria-label={`Copy ${label.toLowerCase()}`}
      >
        <Copy className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
