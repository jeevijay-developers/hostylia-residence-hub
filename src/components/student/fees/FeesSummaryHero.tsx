import type { ReactNode } from "react";
import { AlertCircle, CircleCheck, Clock, RotateCw, ShieldAlert } from "lucide-react";

import { HeroBanner, ReceiptIllustration, TonePill } from "@/components/student/ui";
import { formatInr } from "@/lib/finance";

/** Pills sit on the solid primary card, so they use the card colour as their fill. */
const HERO_PILL = "bg-card";

export type FeesSummaryState =
  | { kind: "loading" }
  | { kind: "error"; onRetry: () => void }
  | { kind: "kyc-locked" }
  | { kind: "ready"; totalDuePaise: number; overdueCount: number; pendingCount: number };

/** "Total Due" hero (mockup top card): outstanding total + overdue / all-clear pill. */
export function FeesSummaryHero({ state }: { state: FeesSummaryState }) {
  let title: ReactNode = "—";
  let pill: ReactNode = null;

  if (state.kind === "loading") {
    title = <span className="block h-9 w-40 animate-pulse rounded-md bg-primary-foreground/20" />;
    pill = <span className="block h-6 w-36 animate-pulse rounded-full bg-primary-foreground/20" />;
  } else if (state.kind === "error") {
    pill = (
      <button
        type="button"
        onClick={state.onRetry}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-card px-3 py-2 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
        Couldn't load · Retry
        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  } else if (state.kind === "kyc-locked") {
    pill = (
      <TonePill tone="warning" icon={ShieldAlert} className={HERO_PILL}>
        Complete KYC to view your fees
      </TonePill>
    );
  } else {
    // A step smaller on narrow phones and wrap-safe, so a large figure never runs
    // over the divider / receipt illustration that sit beside it from 360px up.
    title = (
      <span className="block text-2xl [overflow-wrap:anywhere] min-[400px]:text-3xl sm:text-4xl">
        {formatInr(state.totalDuePaise)}
      </span>
    );
    if (state.overdueCount > 0) {
      pill = (
        <TonePill tone="danger" icon={AlertCircle} className={HERO_PILL}>
          {state.overdueCount} {state.overdueCount === 1 ? "payment" : "payments"} overdue
        </TonePill>
      );
    } else if (state.totalDuePaise > 0) {
      pill = (
        <TonePill tone="info" icon={Clock} className={HERO_PILL}>
          {state.pendingCount} {state.pendingCount === 1 ? "payment" : "payments"} pending
        </TonePill>
      );
    } else {
      pill = (
        <TonePill tone="success" icon={CircleCheck} className={HERO_PILL}>
          All paid up
        </TonePill>
      );
    }
  }

  return (
    <HeroBanner
      eyebrow="Total Due"
      title={title}
      titleAs="p"
      hasDivider
      illustration={<ReceiptIllustration className="h-auto w-full" />}
    >
      {pill}
    </HeroBanner>
  );
}
