import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * Layout route for /super-admin/tenants/*.
 *
 * The list itself lives in super-admin.tenants.index.tsx. This file must render an <Outlet /> —
 * without it the child route resolves but this component is shown instead, so the
 * /super-admin/tenants/new form never appears. Same pattern as admin.students.tsx.
 */
export const Route = createFileRoute("/_authenticated/super-admin/tenants")({
  component: () => <Outlet />,
});
