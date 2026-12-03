/**
 * Accountant top-bar metadata: the screen title shown next to the back button
 * and where that back button goes. Mirrors `warden-route-titles.ts` (same
 * normalisation helpers from `student-route-titles.ts`) so the staff apps
 * behave identically.
 *
 * Titles come from route patterns, never from URL segments that are record
 * ids, so a details page shows "Student Details" rather than a UUID. Back
 * targets are deterministic parent routes (not `history.back()`, which can
 * leave the app when the page was opened from a notification or link).
 */
import { humanise, isIdSegment, pathSegments } from "@/lib/student-route-titles";

export interface AccountantRouteMeta {
  title: string;
  backTo: string;
}

const ACCOUNTANT_ROOT = "/accountant";
export const ACCOUNTANT_HOME = "/accountant/dashboard";
/** Visible top-bar title for Home at `lg`+ (below `lg` the bar shows the brand lockup). */
export const ACCOUNTANT_HOME_TITLE = "Dashboard";
const ACCOUNTANT_PROFILE = "/accountant/profile";
const ACCOUNTANT_STUDENTS = "/accountant/students";

/**
 * Exact (static) accountant routes — one entry per `accountant.*.tsx` file.
 * Keys have no trailing slash. Home is not listed: it has no back button (see
 * `isAccountantHomePath`).
 */
const STATIC_ROUTES: Record<string, AccountantRouteMeta> = {
  // Bottom-nav / primary modules (+ the centre action, Payments).
  "/accountant/students": { title: "Students", backTo: ACCOUNTANT_HOME },
  "/accountant/invoices": { title: "Invoices", backTo: ACCOUNTANT_HOME },
  "/accountant/payments": { title: "Payments", backTo: ACCOUNTANT_HOME },
  "/accountant/refunds": { title: "Refunds", backTo: ACCOUNTANT_HOME },
  // Secondary modules (avatar menu "Tools" / Dashboard quick access).
  "/accountant/fee-plans": { title: "Fee Plans", backTo: ACCOUNTANT_HOME },
  "/accountant/deposit-ledger": { title: "Deposit Ledger", backTo: ACCOUNTANT_HOME },
  "/accountant/reports": { title: "Reports", backTo: ACCOUNTANT_HOME },
  "/accountant/attendance": { title: "Attendance", backTo: ACCOUNTANT_HOME },
  "/accountant/complaints": { title: "Complaints", backTo: ACCOUNTANT_HOME },
  "/accountant/gate": { title: "Gate", backTo: ACCOUNTANT_HOME },
  "/accountant/notices": { title: "Notices", backTo: ACCOUNTANT_HOME },
  "/accountant/mess": { title: "Mess", backTo: ACCOUNTANT_HOME },
  // Account.
  "/accountant/profile": { title: "Profile", backTo: ACCOUNTANT_HOME },
  "/accountant/profile/edit": { title: "Edit Profile", backTo: ACCOUNTANT_PROFILE },
  "/accountant/profile/change-password": {
    title: "Change Password",
    backTo: ACCOUNTANT_PROFILE,
  },
};

/**
 * Dynamic `$id` routes, keyed by their parent path. Any non-static child of
 * these parents IS the `$id` route (the router matches static children
 * first), whatever the id looks like.
 */
const DETAIL_ROUTES: Record<string, AccountantRouteMeta> = {
  "/accountant/students": { title: "Student Details", backTo: ACCOUNTANT_STUDENTS },
};

/**
 * Whether `pathname` is Accountant Home (`/accountant/dashboard`, trailing
 * slashes and the bare `/accountant` root included), so Home never gets a back
 * button that links to itself.
 */
export function isAccountantHomePath(pathname: string): boolean {
  const normalised = "/" + pathSegments(pathname).join("/");
  return normalised === ACCOUNTANT_HOME || normalised === ACCOUNTANT_ROOT;
}

export function accountantRouteMeta(pathname: string): AccountantRouteMeta {
  const segments = pathSegments(pathname);
  const normalised = "/" + segments.join("/");

  const exact = STATIC_ROUTES[normalised];
  if (exact) return exact;

  const parentPath = "/" + segments.slice(0, -1).join("/");
  const detail = segments.length > 0 ? DETAIL_ROUTES[parentPath] : undefined;
  if (detail) return detail;

  // Unknown accountant path: title from the last non-id segment, back to its parent.
  const titleSegment = [...segments].reverse().find((s) => !isIdSegment(s) && s !== "accountant");
  const title = titleSegment ? humanise(titleSegment) : ACCOUNTANT_HOME_TITLE;

  const parentSegments = segments.slice(0, -1);
  while (parentSegments.length > 0 && isIdSegment(parentSegments[parentSegments.length - 1])) {
    parentSegments.pop();
  }
  const fallbackParent = "/" + parentSegments.join("/");
  const backTo =
    parentSegments.length <= 1 || fallbackParent === ACCOUNTANT_ROOT
      ? ACCOUNTANT_HOME
      : fallbackParent;

  return { title, backTo };
}
