import { useMemo, type ReactNode } from "react";
import { AlertCircle, Eye, LayoutGrid, RotateCw } from "lucide-react";

import complaintsBanner from "@/assets/illustrations/complaints-banner.webp";
import { HeroBanner, softCardClasses } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CategoryCard, CategoryCardSkeleton } from "./catalog/CategoryCard";
import { OtherCategoryHint } from "./catalog/OtherCategoryHint";
import type { StudentSelf } from "./create-complaint";
import { useComplaintCategories, type ComplaintWriteAccess } from "./queries";

export interface ComplaintCategoriesScreenProps {
  student: StudentSelf;
  access: ComplaintWriteAccess;
}

/** The property's catch-all category ("Other" / "Others"), if it has one. */
const OTHER_RE = /\bothers?\b/i;

/**
 * Active complaint categories of the student's own property (RLS "categories
 * read tenant"), in the hostel's display order. Tapping one opens the new
 * complaint form with it preselected — only when the student may raise
 * complaints (can_student_edit_complaints); otherwise the cards are informational.
 */
export function ComplaintCategoriesScreen({ student, access }: ComplaintCategoriesScreenProps) {
  const categoriesQ = useComplaintCategories(student.property_id);
  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const otherCategory = useMemo(() => categories.find((c) => OTHER_RE.test(c.name)), [categories]);
  const canRaise = !access.isLoading && access.canWrite;

  let notice: ReactNode = null;
  if (!access.isLoading && !access.canWrite) {
    notice =
      access.canEdit && !access.kycComplete ? (
        <KycGateNotice message="Complete your KYC to raise a new complaint." />
      ) : (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          View only: you can see the categories, but you can&apos;t raise new complaints.
        </p>
      );
  }

  return (
    // Desktop: the full page width (max-w-6xl like the other dashboards) with
    // three / four category columns instead of a narrow two-column strip.
    <div className="mx-auto w-full max-w-6xl space-y-5">
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">Complaint Categories</h1>

      <HeroBanner
        variant="soft"
        tone="primary"
        title="Choose a Complaint Category"
        description="Select the relevant category so your issue reaches the right team."
        artwork={{
          src: complaintsBanner,
          width: 720,
          height: 501,
          // Same crop as the Complaints home banner: a 7:4 box trims the asset's
          // empty top/bottom margins so the clipboard and bushes sit on the edge.
          className: "aspect-[7/4] w-1/2 object-cover object-center sm:w-2/5",
        }}
      />

      {notice}

      <section aria-labelledby="complaint-categories-heading" className="space-y-3">
        <h2 id="complaint-categories-heading" className="sr-only">
          Categories
        </h2>

        {categoriesQ.isLoading ? (
          <ul
            className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4"
            aria-busy="true"
            aria-label="Loading categories"
          >
            {Array.from({ length: 8 }).map((_, i) => (
              <CategoryCardSkeleton key={i} />
            ))}
          </ul>
        ) : categoriesQ.isError ? (
          <div
            role="alert"
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
            )}
          >
            <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
            <p>We couldn&apos;t load the complaint categories.</p>
            <Button type="button" variant="outline" onClick={() => void categoriesQ.refetch()}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : categories.length === 0 ? (
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground",
            )}
          >
            <LayoutGrid className="h-6 w-6 text-primary" aria-hidden="true" />
            <p className="font-medium text-foreground">No complaint categories yet</p>
            <p>Your hostel hasn&apos;t set up complaint categories. Please check back later.</p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">
            {categories.map((c) => (
              <CategoryCard key={c.id} category={c} isInteractive={canRaise} />
            ))}
          </ul>
        )}
      </section>

      {categoriesQ.isSuccess && otherCategory ? (
        <OtherCategoryHint category={otherCategory} isInteractive={canRaise} />
      ) : null}
    </div>
  );
}
