import { lazy, Suspense, type ComponentType } from "react";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loads a chart card (and the chart library behind it, ~90 KB gzipped) after the page has
 * rendered, instead of with it: the page's numbers, tables and actions appear first and the chart
 * streams in a moment later. The placeholder keeps the card's height so nothing jumps.
 *
 *   const TrendCard = lazyChart(() => import("./Charts").then((m) => m.TrendCard), 320);
 *
 * The chart module must not also be imported statically anywhere on the page, or it stays in
 * the page's bundle.
 */
export function lazyChart<P extends object>(
  load: () => Promise<ComponentType<P>>,
  minHeight: number,
) {
  const Lazy = lazy(async () => ({ default: await load() }));
  function LazyChart(props: P) {
    return (
      <Suspense
        fallback={
          <Skeleton
            className="h-full w-full rounded-2xl"
            style={{ minHeight }}
            aria-busy="true"
            aria-label="Loading chart"
          />
        }
      >
        <Lazy {...props} />
      </Suspense>
    );
  }
  return LazyChart;
}
