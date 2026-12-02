import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export interface ReportTab {
  value: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

/**
 * The Reports page's sections as tabs. Only the active tab is mounted, so a report's queries run
 * only when it is opened. The tab bar scrolls sideways on small screens.
 */
export function ReportsTabs({ tabs, defaultValue }: { tabs: ReportTab[]; defaultValue?: string }) {
  return (
    <Tabs defaultValue={defaultValue ?? tabs[0]?.value} className="min-w-0 space-y-4">
      <div className="overflow-x-auto [scrollbar-width:none]">
        <TabsList className="h-auto gap-1 rounded-xl p-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <TabsTrigger
                key={t.value}
                value={t.value}
                className="gap-1.5 rounded-lg px-3 py-1.5 data-[state=active]:text-primary"
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {t.label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value} className="mt-0">
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
