import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

/** A report card: icon + title + subtitle, optional actions (filters, export) and its content. */
export function ReportCard({
  icon,
  title,
  description,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <ModuleCardTitle icon={icon} title={title} description={description} />
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
