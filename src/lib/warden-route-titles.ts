/**
 * Warden top-bar metadata: the screen title shown next to the back button and
 * where that back button goes. Mirrors `student-route-titles.ts` /
 * `parent-route-titles.ts` (same normalisation helpers) so the three apps
 * behave identically.
 *
 * Titles come from route patterns, never from URL segments that are record
 * ids, so a details page shows "Student Details" rather than a UUID. Back
 * targets are deterministic parent routes (not `history.back()`, which can
 * leave the app when the page was opened from a notification or link).
 */
import { humanise, isIdSegment, pathSegments } from "@/lib/student-route-titles";

export interface WardenRouteMeta {
  title: string;
  backTo: string;
}

const WARDEN_ROOT = "/warden";
export const WARDEN_HOME = "/warden/daily-brief";
/** Visible top-bar title for Home at `lg`+ (below `lg` the bar shows the brand lockup). */
export const WARDEN_HOME_TITLE = "Daily Brief";
const WARDEN_PROFILE = "/warden/profile";
const WARDEN_FINANCE = "/warden/finance";
const WARDEN_STUDENTS = "/warden/students";

/**
 * Exact (static) warden routes — one entry per `warden.*.tsx` file. Keys have
 * no trailing slash. Home is not listed: it has no back button (see
 * `isWardenHomePath`).
 */
const STATIC_ROUTES: Record<string, WardenRouteMeta> = {
  // Bottom-nav / primary modules.
  "/warden/students": { title: "Students", backTo: WARDEN_HOME },
  "/warden/attendance": { title: "Attendance", backTo: WARDEN_HOME },
  "/warden/complaints": { title: "Complaints", backTo: WARDEN_HOME },
  "/warden/gate": { title: "Gate", backTo: WARDEN_HOME },
  // Secondary modules (avatar menu "Tools" / Daily Brief "Quick access").
  "/warden/allocations": { title: "Room Allocation", backTo: WARDEN_HOME },
  "/warden/rooms-beds": { title: "Rooms & Beds", backTo: "/warden/allocations" },
  "/warden/mess": { title: "Mess", backTo: WARDEN_HOME },
  "/warden/notices": { title: "Notices", backTo: WARDEN_HOME },
  "/warden/reports": { title: "Reports", backTo: WARDEN_HOME },
  "/warden/activity": { title: "Recent Activity", backTo: WARDEN_HOME },
  // Finance landing + its sub-pages.
  "/warden/finance": { title: "Finance", backTo: WARDEN_HOME },
  "/warden/fee-plans": { title: "Fee Templates", backTo: WARDEN_FINANCE },
  // Cash collection (the Warden's only finance page; /warden/finance redirects here, so Back goes
  // Home — going "back" to /warden/finance would bounce straight back to this page).
  "/warden/invoices": { title: "Collect Payments", backTo: WARDEN_HOME },
  "/warden/payments": { title: "Payments", backTo: WARDEN_FINANCE },
  "/warden/refunds": { title: "Refunds", backTo: WARDEN_FINANCE },
  "/warden/revenue": { title: "Revenue & Collections", backTo: WARDEN_FINANCE },
  // Account.
  "/warden/profile": { title: "Profile", backTo: WARDEN_HOME },
  "/warden/profile/edit": { title: "Edit Profile", backTo: WARDEN_PROFILE },
  "/warden/profile/change-password": { title: "Change Password", backTo: WARDEN_PROFILE },
};

/**
 * Dynamic `$id` routes, keyed by their parent path. Any non-static child of
 * these parents IS the `$id` route (the router matches static children
 * first), whatever the id looks like.
 */
const DETAIL_ROUTES: Record<string, WardenRouteMeta> = {
  "/warden/students": { title: "Student Details", backTo: WARDEN_STUDENTS },
  "/warden/move-out": { title: "Move-out", backTo: WARDEN_STUDENTS },
};

/**
 * Whether `pathname` is Warden Home (`/warden/daily-brief`, trailing slashes
 * and the bare `/warden` root included), so Home never gets a back button
 * that links to itself.
 */
export function isWardenHomePath(pathname: string): boolean {
  const normalised = "/" + pathSegments(pathname).join("/");
  return normalised === WARDEN_HOME || normalised === WARDEN_ROOT;
}

export function wardenRouteMeta(pathname: string): WardenRouteMeta {
  const segments = pathSegments(pathname);
  const normalised = "/" + segments.join("/");

  const exact = STATIC_ROUTES[normalised];
  if (exact) return exact;

  const parentPath = "/" + segments.slice(0, -1).join("/");
  const detail = segments.length > 0 ? DETAIL_ROUTES[parentPath] : undefined;
  if (detail) return detail;

  // Unknown warden path: title from the last non-id segment, back to its parent.
  const titleSegment = [...segments].reverse().find((s) => !isIdSegment(s) && s !== "warden");
  const title = titleSegment ? humanise(titleSegment) : WARDEN_HOME_TITLE;

  const parentSegments = segments.slice(0, -1);
  while (parentSegments.length > 0 && isIdSegment(parentSegments[parentSegments.length - 1])) {
    parentSegments.pop();
  }
  const fallbackParent = "/" + parentSegments.join("/");
  const backTo =
    parentSegments.length <= 1 || fallbackParent === WARDEN_ROOT ? WARDEN_HOME : fallbackParent;

  return { title, backTo };
}
