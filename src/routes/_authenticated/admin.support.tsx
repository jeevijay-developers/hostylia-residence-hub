import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * Layout route for /admin/support/*.
 *
 * The list itself lives in admin.support.index.tsx. This file must render an <Outlet /> —
 * without it the child route resolves but this component is shown instead, so the
 * /admin/support/$id ticket page never appears. Same pattern as admin.students.tsx.
 */
export const Route = createFileRoute("/_authenticated/admin/support")({
  component: () => <Outlet />,
});
