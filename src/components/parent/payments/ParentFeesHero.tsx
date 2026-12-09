import type { ReactNode } from "react";
import { AlertCircle, CircleCheck, Clock, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { HeroBanner, ReceiptIllustration, TonePill } from "@/components/student/ui";
import { formatInr } from "@/lib/finance";

/** Pills sit on the solid primary card, so they use the card colour as their fill. */
const HERO_PILL = "bg-card";

export type ParentFeesHeroState =
  | { kind: "loading" }
  | { kind: "error"; onRetry: () => void }
  | { kind: "ready"; totalDuePaise: number; overdueCount: number; pendingCount: number };

/** "Total due" hero for the selected child: outstanding total + overdue / pending / all-clear pill. */
export function ParentFeesHero({
  state,
  childName,
}: {
  state: ParentFeesHeroState;
  childName: string;
}) {
  const { t } = useTranslation();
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
        {t("parent.payments.heroRetry")}
        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  } else {
    title = (
      <span className="block text-2xl [overflow-wrap:anywhere] min-[400px]:text-3xl sm:text-4xl lg:text-2xl">
        {formatInr(state.totalDuePaise)}
      </span>
    );
    if (state.overdueCount > 0) {
      pill = (
        <TonePill tone="danger" icon={AlertCircle} className={HERO_PILL}>
          {t("parent.payments.heroOverdue", { count: state.overdueCount })}
        </TonePill>
      );
    } else if (state.totalDuePaise > 0) {
      pill = (
        <TonePill tone="info" icon={Clock} className={HERO_PILL}>
          {t("parent.payments.heroPending", { count: state.pendingCount })}
        </TonePill>
      );
    } else {
      pill = (
        <TonePill tone="success" icon={CircleCheck} className={HERO_PILL}>
          {t("parent.payments.heroAllPaid")}
        </TonePill>
      );
    }
  }

  return (
    <HeroBanner
      eyebrow={t("parent.payments.heroEyebrow", { name: childName })}
      title={title}
      titleAs="p"
      hasDivider
      illustration={<ReceiptIllustration className="h-auto w-full" />}
    >
      {pill}
    </HeroBanner>
  );
}
