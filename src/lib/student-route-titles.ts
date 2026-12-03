/**
 * Student top-bar metadata: the screen title shown next to the back button
 * and where that back button goes. Pure (no React/router imports) so it can be
 * reasoned about from the pathname alone.
 *
 * Titles come from route patterns, never from URL segments that are record
 * ids, so a details page shows "Gate Pass Details" rather than a UUID.
 * Back targets are deterministic parent routes (not `history.back()`, which
 * can leave the app when the page was opened from a notification or link).
 */

export interface StudentRouteMeta {
  title: string;
  backTo: string;
}

const STUDENT_ROOT = "/student";
const STUDENT_HOME = "/student/home";

/**
 * Exact (static) student routes. Keys have no trailing slash. Home is not
 * listed: it has no back button (see `isStudentHomePath`).
 */
const STATIC_ROUTES: Record<string, StudentRouteMeta> = {
  "/student/fees": { title: "Fees", backTo: STUDENT_HOME },
  "/student/refunds": { title: "Refunds", backTo: STUDENT_HOME },
  "/student/attendance": { title: "Attendance", backTo: STUDENT_HOME },
  "/student/gate-pass": { title: "Gate Pass", backTo: STUDENT_HOME },
  "/student/mess": { title: "Mess", backTo: STUDENT_HOME },
  "/student/complaints": { title: "Complaints", backTo: STUDENT_HOME },
  "/student/complaints/my": { title: "My Complaints", backTo: "/student/complaints" },
  "/student/complaints/categories": {
    title: "Complaint Categories",
    backTo: "/student/complaints",
  },
  "/student/complaints/help": { title: "Hostel Help", backTo: "/student/complaints" },
  "/student/notices": { title: "Notices", backTo: STUDENT_HOME },
  "/student/profile": { title: "Profile", backTo: STUDENT_HOME },
};

/** Dynamic `$id` routes, keyed by their parent path. */
const DETAIL_ROUTES: Record<string, StudentRouteMeta> = {
  "/student/gate-pass": { title: "Gate Pass Details", backTo: "/student/gate-pass" },
  "/student/complaints": { title: "Complaint Details", backTo: "/student/complaints/my" },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isIdSegment(segment: string): boolean {
  return UUID_RE.test(segment) || /^\d+$/.test(segment);
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** "gate-pass" -> "Gate Pass". */
export function humanise(segment: string): string {
  return segment
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Path segments with empty ones (leading/trailing/double slashes) dropped. */
export function pathSegments(pathname: string): string[] {
  return pathname.split("/").filter(Boolean).map(safeDecode);
}

/**
 * Whether `pathname` is Student Home, using the same normalisation as
 * `studentRouteMeta` so `/student/home/` is Home too (never a back button that
 * links to the page the student is already on).
 */
export function isStudentHomePath(pathname: string): boolean {
  return "/" + pathSegments(pathname).join("/") === STUDENT_HOME;
}

export function studentRouteMeta(pathname: string): StudentRouteMeta {
  const segments = pathSegments(pathname);
  const normalised = "/" + segments.join("/");

  const exact = STATIC_ROUTES[normalised];
  if (exact) return exact;

  const last = segments.at(-1);
  const parentPath = "/" + segments.slice(0, -1).join("/");

  // Any non-static child of a parent with a `$id` route IS that `$id` route
  // (the router matches static children first), whatever the id looks like.
  const detail = last !== undefined ? DETAIL_ROUTES[parentPath] : undefined;
  if (detail) return detail;

  // Unknown student path: title from the last non-id segment, back to its parent.
  const titleSegment = [...segments].reverse().find((s) => !isIdSegment(s) && s !== "student");
  const title = titleSegment ? humanise(titleSegment) : "Home";

  // Parent = drop the last segment, then any trailing id segments (an id on
  // its own is never a screen); the student root itself means Home.
  const parentSegments = segments.slice(0, -1);
  while (parentSegments.length > 0 && isIdSegment(parentSegments[parentSegments.length - 1])) {
    parentSegments.pop();
  }
  const fallbackParent = "/" + parentSegments.join("/");
  const backTo =
    parentSegments.length <= 1 || fallbackParent === STUDENT_ROOT ? STUDENT_HOME : fallbackParent;

  return { title, backTo };
}
