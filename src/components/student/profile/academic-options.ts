/**
 * Suggestions for the student's Academic Information edit sheet. Hostylia
 * serves coaching-institute hostels and PGs, so the course list leads with
 * competitive-exam programmes, then common UG/PG degrees and diplomas. These
 * are suggestions only: the field still accepts any course name.
 */
export const COURSE_SUGGESTIONS: readonly string[] = [
  // Engineering & medical entrance coaching
  "JEE Main",
  "JEE Main + Advanced",
  "NEET-UG",
  "NEET-PG",
  "AIIMS / JIPMER preparation",
  "KVPY / Olympiad preparation",
  "Foundation (Class 8–10)",
  "Class 11 (Science – PCM)",
  "Class 11 (Science – PCB)",
  "Class 12 (Science – PCM)",
  "Class 12 (Science – PCB)",
  "Class 11 (Commerce)",
  "Class 12 (Commerce)",
  "Class 11 (Arts / Humanities)",
  "Class 12 (Arts / Humanities)",
  // Government & other competitive exams
  "UPSC Civil Services (CSE)",
  "State PSC",
  "SSC CGL",
  "SSC CHSL",
  "Banking (IBPS / SBI PO & Clerk)",
  "RBI Grade B",
  "Railways (RRB NTPC / Group D)",
  "Defence (NDA / CDS / AFCAT)",
  "CAT / MBA entrance",
  "CLAT / Law entrance",
  "CUET-UG",
  "GATE",
  "CA Foundation",
  "CA Intermediate",
  "CA Final",
  "CS (Company Secretary)",
  "CMA",
  "NIFT / NID design entrance",
  "IELTS / TOEFL / GRE",
  // Undergraduate degrees
  "B.Tech / B.E.",
  "MBBS",
  "BDS",
  "B.Pharm",
  "B.Sc Nursing",
  "BAMS",
  "BHMS",
  "B.Sc",
  "B.Sc (Computer Science)",
  "BCA",
  "B.Com",
  "B.Com (Hons)",
  "BBA",
  "BA",
  "BA (Hons)",
  "BA LLB",
  "LLB",
  "B.Arch",
  "B.Des",
  "B.Ed",
  "BHM (Hotel Management)",
  "BJMC (Journalism)",
  // Postgraduate degrees
  "M.Tech / M.E.",
  "MBA",
  "PGDM",
  "MCA",
  "M.Sc",
  "M.Com",
  "MA",
  "LLM",
  "MD / MS",
  "M.Pharm",
  "M.Ed",
  "PhD",
  // Diplomas
  "Diploma (Polytechnic)",
  "ITI",
  "D.Pharm",
  "D.El.Ed",
];

/**
 * Academic years for the Batch dropdown, newest first: two years ahead down to
 * five years back, e.g. "2027-28" … "2021-22". The Indian academic year runs
 * roughly June–May, so from June the current calendar year starts a new batch.
 * A saved value that is not in the list (older free-text data) is kept and
 * offered as its own option by the caller.
 */
export function academicYearOptions(now: Date = new Date()): string[] {
  const currentStart = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  const years: string[] = [];
  for (let start = currentStart + 2; start >= currentStart - 5; start--) {
    years.push(`${start}-${String((start + 1) % 100).padStart(2, "0")}`);
  }
  return years;
}

/** Up to `limit` course suggestions matching `query` (prefix matches first, then substring). */
export function matchCourses(query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return COURSE_SUGGESTIONS.slice(0, limit);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const course of COURSE_SUGGESTIONS) {
    const c = course.toLowerCase();
    if (c === q) continue;
    if (c.startsWith(q)) starts.push(course);
    else if (c.includes(q) || c.replace(/[^a-z0-9]/g, "").includes(q.replace(/[^a-z0-9]/g, "")))
      contains.push(course);
  }
  return [...starts, ...contains].slice(0, limit);
}
