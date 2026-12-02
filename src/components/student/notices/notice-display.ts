/**
 * Display vocabulary for the student Notices screen: priority tones/icons,
 * category labels, recency groups, search and IST date formatting.
 *
 * Pure (no React) so the grouping rules are easy to reason about. Values mirror
 * the real `notices` CHECK constraints:
 *   priority  NORMAL | IMPORTANT | URGENT
 *   category  GENERAL | MESS | MAINTENANCE | ACADEMIC | FACILITIES | EVENT | EMERGENCY
 */
import { formatDistance } from "date-fns";
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  Megaphone,
  PartyPopper,
  Siren,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import { IST_TIME_ZONE, formatIstDateTime, isoToIstInput } from "@/lib/ist";
import type { NoticeRow } from "@/lib/notifications";

export type StudentNotice = Pick<
  NoticeRow,
  | "id"
  | "title"
  | "body"
  | "priority"
  | "category"
  | "audience_type"
  | "created_at"
  | "published_at"
  | "expires_at"
>;

// ---------------------------------------------------------------------------
// Priority
// ---------------------------------------------------------------------------

export type NoticePriority = "URGENT" | "IMPORTANT" | "NORMAL";

export interface NoticePriorityMeta {
  label: string;
  tone: StudentTone;
  icon: LucideIcon;
}

export const NOTICE_PRIORITY_META: Record<NoticePriority, NoticePriorityMeta> = {
  URGENT: { label: "Urgent", tone: "danger", icon: AlertTriangle },
  IMPORTANT: { label: "Important", tone: "warning", icon: Megaphone },
  NORMAL: { label: "Normal", tone: "info", icon: Bell },
};

/** Unknown values (should not happen under the CHECK constraint) read as Normal. */
export function noticePriority(value: string): NoticePriority {
  return value === "URGENT" || value === "IMPORTANT" ? value : "NORMAL";
}

export type NoticePriorityFilter = "ALL" | NoticePriority;

export const NOTICE_PRIORITY_FILTERS: ReadonlyArray<{
  value: NoticePriorityFilter;
  label: string;
}> = [
  { value: "ALL", label: "All" },
  { value: "URGENT", label: "Urgent" },
  { value: "IMPORTANT", label: "Important" },
  { value: "NORMAL", label: "Normal" },
];

export function countByPriority(
  notices: ReadonlyArray<StudentNotice>,
): Record<NoticePriorityFilter, number> {
  const counts: Record<NoticePriorityFilter, number> = {
    ALL: notices.length,
    URGENT: 0,
    IMPORTANT: 0,
    NORMAL: 0,
  };
  for (const n of notices) counts[noticePriority(n.priority)] += 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Category
// ---------------------------------------------------------------------------

const CATEGORY_META: Record<string, { label: string; icon: LucideIcon }> = {
  MESS: { label: "Mess", icon: UtensilsCrossed },
  MAINTENANCE: { label: "Maintenance", icon: Wrench },
  ACADEMIC: { label: "Academic", icon: BookOpen },
  FACILITIES: { label: "Facilities", icon: Building2 },
  EVENT: { label: "Event", icon: PartyPopper },
  EMERGENCY: { label: "Emergency", icon: Siren },
};

/**
 * Category chip for the meta row. GENERAL is the column default (every
 * uncategorised notice), so it carries no information and is not shown.
 */
export function noticeCategoryMeta(
  category: string | null | undefined,
): { label: string; icon: LucideIcon } | null {
  if (!category || category === "GENERAL") return null;
  return CATEGORY_META[category] ?? null;
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** When the notice went out: published_at (always set on PUBLISHED rows), else created_at. */
export function noticeTime(n: Pick<StudentNotice, "published_at" | "created_at">): string {
  return n.published_at ?? n.created_at;
}

function toMs(value: string): number {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Whole IST calendar days between two instants (b - a), using IST wall-clock dates. */
function istDayDiff(a: number, b: number): number {
  const day = (ms: number) => {
    const key = isoToIstInput(new Date(ms)).slice(0, 10); // YYYY-MM-DD in IST
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / 86_400_000;
  };
  return Math.round(day(b) - day(a));
}

/** "Published 13 days ago · 19 Nov 2026, 4:29 pm IST" pieces. */
export function publishedLabel(n: StudentNotice, now: number) {
  const at = noticeTime(n);
  const ms = toMs(at);
  const relative = ms ? formatDistance(Math.min(ms, now), now, { addSuffix: true }) : "";
  return { iso: at, relative, absolute: formatIstDateTime(at) };
}

const expiryFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** How soon a notice whose expiry is close should read as time-sensitive. */
const EXPIRES_SOON_MS = 48 * 60 * 60 * 1000;

/** "Expires 30 Nov, 6:00 pm IST" (year added when not this year); null when there is no expiry. */
export function expiryLabel(
  n: Pick<StudentNotice, "expires_at">,
  now: number,
): { iso: string; text: string; isSoon: boolean } | null {
  if (!n.expires_at) return null;
  const ms = toMs(n.expires_at);
  if (!ms) return null;
  const p: Record<string, string> = {};
  for (const part of expiryFormatter.formatToParts(new Date(ms))) p[part.type] = part.value;
  const sameYear =
    isoToIstInput(new Date(ms)).slice(0, 4) === isoToIstInput(new Date(now)).slice(0, 4);
  const days = istDayDiff(now, ms);
  const time = `${p.hour}:${p.minute} ${(p.dayPeriod ?? "").toLowerCase()} IST`;
  const date =
    days === 0
      ? "today"
      : days === 1
        ? "tomorrow"
        : `${p.day} ${p.month}${sameYear ? "" : ` ${p.year}`}`;
  return {
    iso: n.expires_at,
    text: `Expires ${date}, ${time}`,
    isSoon: ms - now <= EXPIRES_SOON_MS,
  };
}

// ---------------------------------------------------------------------------
// Search + grouping
// ---------------------------------------------------------------------------

export function matchesNoticeSearch(n: Pick<StudentNotice, "title" | "body">, query: string) {
  const q = query.trim().toLocaleLowerCase("en-IN");
  if (!q) return true;
  return (
    n.title.toLocaleLowerCase("en-IN").includes(q) || n.body.toLocaleLowerCase("en-IN").includes(q)
  );
}

export type NoticeGroupKey = "pinned" | "today" | "week" | "earlier";

export interface NoticeGroup {
  key: NoticeGroupKey;
  label: string;
  notices: StudentNotice[];
}

const GROUP_LABEL: Record<NoticeGroupKey, string> = {
  pinned: "Pinned urgent",
  today: "Today",
  week: "This week",
  earlier: "Earlier",
};

/** How long an urgent notice stays pinned after publishing / before its expiry. */
const PIN_WINDOW_DAYS = 7;
const PIN_WINDOW_MS = PIN_WINDOW_DAYS * 86_400_000;

/**
 * Pinned = URGENT and still time-relevant: published within the last 7 IST
 * days, or its admin-set expiry falls within the next 7 days (a deadline is
 * close). Any other urgent notice, even with a far-off expiry, falls back into
 * its recency group so the pin area never fills with stale alerts.
 */
export function isPinnedNotice(n: StudentNotice, now: number): boolean {
  if (noticePriority(n.priority) !== "URGENT") return false;
  if (istDayDiff(toMs(noticeTime(n)), now) < PIN_WINDOW_DAYS) return true;
  if (!n.expires_at) return false;
  const untilExpiry = toMs(n.expires_at) - now;
  return untilExpiry > 0 && untilExpiry <= PIN_WINDOW_MS;
}

/**
 * Newest first, grouped by IST calendar recency: Today, This week (the
 * previous 6 days), Earlier. With `pinUrgent`, live urgent notices are lifted
 * into a "Pinned urgent" group at the top. Empty groups are dropped.
 */
export function groupNotices(
  notices: ReadonlyArray<StudentNotice>,
  now: number,
  pinUrgent: boolean,
): NoticeGroup[] {
  const sorted = [...notices].sort((a, b) => toMs(noticeTime(b)) - toMs(noticeTime(a)));
  const buckets: Record<NoticeGroupKey, StudentNotice[]> = {
    pinned: [],
    today: [],
    week: [],
    earlier: [],
  };
  for (const n of sorted) {
    if (pinUrgent && isPinnedNotice(n, now)) {
      buckets.pinned.push(n);
      continue;
    }
    const days = istDayDiff(toMs(noticeTime(n)), now);
    if (days <= 0) buckets.today.push(n);
    else if (days < 7) buckets.week.push(n);
    else buckets.earlier.push(n);
  }
  return (["pinned", "today", "week", "earlier"] as const)
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, label: GROUP_LABEL[key], notices: buckets[key] }));
}
