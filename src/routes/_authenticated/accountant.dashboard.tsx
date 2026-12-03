import { createFileRoute } from "@tanstack/react-router";

import { AccountantDashboardScreen } from "@/components/accountant/dashboard";

/**
 * Accountant home. Every receivables figure comes from the database-aggregated
 * collection report (fn_collection_report / fn_aging_buckets — the same source
 * as Reports and the Admin Revenue page), run with the accountant's own rights,
 * so no invoice is dropped by a row limit and collections are net of completed
 * refunds. See AccountantDashboardScreen.
 */
export const Route = createFileRoute("/_authenticated/accountant/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Hostylia" }] }),
  component: AccountantDashboardScreen,
});
