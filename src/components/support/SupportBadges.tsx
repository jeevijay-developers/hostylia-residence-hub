import { cn } from "@/lib/utils";
import {
  supportCategoryMeta,
  supportPriorityMeta,
  supportStatusMeta,
  type SupportMeta,
} from "@/lib/support-display";

/** Support ticket pills: always icon + colour + text, semantic tones only. */
function Pill({ meta }: { meta: SupportMeta }) {
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        meta.className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function SupportStatusPill({ status }: { status: string }) {
  return <Pill meta={supportStatusMeta(status)} />;
}

export function SupportPriorityPill({ priority }: { priority: string }) {
  return <Pill meta={supportPriorityMeta(priority)} />;
}

export function SupportCategoryPill({ category }: { category: string }) {
  return <Pill meta={supportCategoryMeta(category)} />;
}

/** The category icon in a tile, for the ticket subject cell. */
export function SupportCategoryTile({ category }: { category: string }) {
  const meta = supportCategoryMeta(category);
  const Icon = meta.icon;
  return (
    <span
      className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", meta.className)}
      aria-hidden="true"
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}
