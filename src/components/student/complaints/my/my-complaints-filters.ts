import type { ComplaintWithRelations } from "@/lib/complaint";
import { complaintPriorityEnum, type ComplaintPriority } from "@/schemas/complaint";
import { COMPLAINT_PRIORITIES } from "../complaint-priority";

/** The row fields the My Complaints list filters / sorts / searches on. */
export type MyComplaintListRow = Pick<
  ComplaintWithRelations,
  | "id"
  | "complaint_number"
  | "title"
  | "category_id"
  | "category_name"
  | "priority"
  | "status"
  | "created_at"
  | "is_anonymous"
>;

export type ComplaintSort = "newest" | "oldest" | "priority";

/** Category filter key: a category id, "none" for uncategorised, or "any". */
export type CategoryFilterKey = string;

export interface MyComplaintSheetFilters {
  priority: ComplaintPriority | "any";
  category: CategoryFilterKey;
  sort: ComplaintSort;
}

export const DEFAULT_SHEET_FILTERS: MyComplaintSheetFilters = {
  priority: "any",
  category: "any",
  sort: "newest",
};

export const ANY_CATEGORY = "any";
export const UNCATEGORISED = "none";

export const SORT_OPTIONS: ReadonlyArray<{ value: ComplaintSort; label: string }> = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "priority", label: "Highest priority" },
];

/** Priorities for the filter chips, most severe first. */
export const PRIORITY_FILTER_ORDER: readonly ComplaintPriority[] = [
  ...COMPLAINT_PRIORITIES,
].reverse();

export function isComplaintPriority(value: string): value is ComplaintPriority {
  return complaintPriorityEnum.safeParse(value).success;
}

/** Number of sheet settings that differ from the defaults (for the filter button badge). */
export function activeSheetFilterCount(f: MyComplaintSheetFilters): number {
  return (
    (f.priority !== "any" ? 1 : 0) +
    (f.category !== ANY_CATEGORY ? 1 : 0) +
    (f.sort !== DEFAULT_SHEET_FILTERS.sort ? 1 : 0)
  );
}

export interface CategoryOption {
  key: CategoryFilterKey;
  name: string;
}

/**
 * Category choices for the filter, taken from the student's own complaints
 * (so every option has at least one match), sorted by name; "Uncategorised" last.
 */
export function categoryOptions(rows: ReadonlyArray<MyComplaintListRow>): CategoryOption[] {
  const byKey = new Map<string, string>();
  let hasUncategorised = false;
  for (const r of rows) {
    if (r.category_id) byKey.set(r.category_id, r.category_name ?? "Category");
    else hasUncategorised = true;
  }
  const options = [...byKey.entries()]
    .map(([key, name]) => ({ key, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "en-IN"));
  if (hasUncategorised) options.push({ key: UNCATEGORISED, name: "Uncategorised" });
  return options;
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Case-insensitive match on title, category name or complaint number ("2611 0005" finds "C-2611-0005"). */
export function matchesComplaintSearch(row: MyComplaintListRow, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  const fields = [row.title, row.category_name ?? "", row.complaint_number ?? ""];
  if (fields.some((f) => f.toLowerCase().includes(query))) return true;
  const compactQuery = compact(query);
  return compactQuery.length > 0 && compact(row.complaint_number ?? "").includes(compactQuery);
}

export function matchesSheetFilters(row: MyComplaintListRow, f: MyComplaintSheetFilters): boolean {
  if (f.priority !== "any" && row.priority !== f.priority) return false;
  if (f.category === ANY_CATEGORY) return true;
  if (f.category === UNCATEGORISED) return !row.category_id;
  return row.category_id === f.category;
}

function priorityRank(priority: string): number {
  return isComplaintPriority(priority) ? COMPLAINT_PRIORITIES.indexOf(priority) : -1;
}

function createdAtMs(row: MyComplaintListRow): number {
  const ms = new Date(row.created_at).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/** Returns a new sorted array; ties fall back to newest first. */
export function sortComplaints<T extends MyComplaintListRow>(
  rows: ReadonlyArray<T>,
  sort: ComplaintSort,
): T[] {
  return [...rows].sort((a, b) => {
    if (sort === "oldest") return createdAtMs(a) - createdAtMs(b);
    if (sort === "priority") {
      const diff = priorityRank(b.priority) - priorityRank(a.priority);
      if (diff !== 0) return diff;
    }
    return createdAtMs(b) - createdAtMs(a);
  });
}
