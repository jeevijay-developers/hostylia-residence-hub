import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import { ParentAttendanceScreen } from "@/components/parent/attendance/ParentAttendanceScreen";
import { currentMonthIst } from "@/components/parent/attendance/attendance-format";
import { ParentPageFrame } from "@/components/parent/ParentPageFrame";
import { ParentScreen } from "@/components/parent/ui";

export const Route = createFileRoute("/_authenticated/parent/attendance")({
  // `month` ("YYYY-MM") keeps the selected month in the URL (back / share / refresh).
  validateSearch: z.object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional()
      .catch(undefined),
  }),
  component: ParentAttendancePage,
});

function ParentAttendancePage() {
  const { t } = useTranslation();
  const { month: searchMonth } = Route.useSearch();
  const navigate = Route.useNavigate();
  const maxMonth = currentMonthIst();
  // No attendance exists in the future: clamp a future month to the current one.
  const month = searchMonth && searchMonth <= maxMonth ? searchMonth : maxMonth;

  const setMonth = (next: string) => {
    void navigate({
      search: { month: next === maxMonth ? undefined : next },
      replace: true,
    });
  };

  return (
    <ParentScreen title={t("parent.attendance.title")}>
      <ParentPageFrame>
        {(child) => (
          <ParentAttendanceScreen
            child={child}
            month={month}
            maxMonth={maxMonth}
            onMonthChange={setMonth}
          />
        )}
      </ParentPageFrame>
    </ParentScreen>
  );
}
