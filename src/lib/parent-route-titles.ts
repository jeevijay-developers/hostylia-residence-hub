/**
 * Parent top-bar metadata: the screen title shown next to the back button and
 * where that back button goes. Mirrors `student-route-titles.ts` (same
 * normalisation helpers) so the two apps behave identically.
 *
 * Titles come from route patterns, never from URL segments that are record
 * ids. Back targets are deterministic parent routes (not `history.back()`,
 * which can leave the app when the page was opened from a notification).
 */
import { humanise, isIdSegment, pathSegments } from "@/lib/student-route-titles";

export interface ParentRouteMeta {
  title: string;
  backTo: string;
}

const PARENT_ROOT = "/parent";
export const PARENT_HOME = "/parent/overview";
const PARENT_PROFILE = "/parent/profile";

/**
 * Exact (static) parent routes. Keys have no trailing slash. Home is not
 * listed: it has no back button (see `isParentHomePath`).
 */
const STATIC_ROUTES: Record<string, ParentRouteMeta> = {
  "/parent/attendance": { title: "Attendance", backTo: PARENT_HOME },
  "/parent/gate-pass": { title: "Gate Pass", backTo: PARENT_HOME },
  "/parent/payments": { title: "Payments", backTo: PARENT_HOME },
  "/parent/complaints": { title: "Complaints", backTo: PARENT_HOME },
  "/parent/messages": { title: "Messages", backTo: PARENT_HOME },
  "/parent/profile": { title: "Profile", backTo: PARENT_HOME },
  "/parent/profile/edit": { title: "Edit Profile", backTo: PARENT_PROFILE },
  "/parent/profile/change-password": { title: "Change Password", backTo: PARENT_PROFILE },
};

/**
 * Whether `pathname` is Parent Home (`/parent/overview`, trailing slashes and
 * the bare `/parent` root included), so Home never gets a back button that
 * links to itself.
 */
export function isParentHomePath(pathname: string): boolean {
  const normalised = "/" + pathSegments(pathname).join("/");
  return normalised === PARENT_HOME || normalised === PARENT_ROOT;
}

export function parentRouteMeta(pathname: string): ParentRouteMeta {
  const segments = pathSegments(pathname);
  const normalised = "/" + segments.join("/");

  const exact = STATIC_ROUTES[normalised];
  if (exact) return exact;

  // Unknown parent path: title from the last non-id segment, back to its parent.
  const titleSegment = [...segments].reverse().find((s) => !isIdSegment(s) && s !== "parent");
  const title = titleSegment ? humanise(titleSegment) : "Home";

  const parentSegments = segments.slice(0, -1);
  while (parentSegments.length > 0 && isIdSegment(parentSegments[parentSegments.length - 1])) {
    parentSegments.pop();
  }
  const fallbackParent = "/" + parentSegments.join("/");
  const backTo =
    parentSegments.length <= 1 || fallbackParent === PARENT_ROOT ? PARENT_HOME : fallbackParent;

  return { title, backTo };
}
