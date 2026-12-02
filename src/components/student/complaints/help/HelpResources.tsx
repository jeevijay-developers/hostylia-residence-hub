import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronRight,
  Megaphone,
  ShieldCheck,
  Utensils,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { GatePassRulesSheet } from "@/components/student/gate-pass/GatePassRulesSheet";
import { IconTile, SectionTitle, softCardClasses, type StudentTone } from "@/components/student/ui";
import { useStudentPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

export interface HelpResourcesProps {
  studentId: string;
}

const ROW_CLASSES = cn(
  softCardClasses,
  "flex h-full min-h-16 w-full items-start gap-2 p-3 text-left transition-colors @3xs:items-center hover:border-primary/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4",
);

function ResourceBody({
  icon,
  tone,
  title,
  description,
}: {
  icon: LucideIcon;
  tone: StudentTone;
  title: string;
  description: string;
}) {
  return (
    <>
      {/* Narrow cells (two columns on a phone) stack the icon above the text. */}
      <span className="flex min-w-0 flex-1 flex-col gap-2.5 @3xs:flex-row @3xs:items-center @3xs:gap-3">
        <IconTile icon={icon} tone={tone} size="md" />
        <span className="block min-w-0 flex-1">
          <span className="block break-words font-semibold leading-snug text-foreground">
            {title}
          </span>
          <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">
            {description}
          </span>
        </span>
      </span>
      <ChevronRight
        className="mt-3 h-5 w-5 shrink-0 text-muted-foreground @3xs:mt-0"
        aria-hidden="true"
      />
    </>
  );
}

/**
 * Links to real student pages only, each shown when the student may view
 * that module (same check as StudentModuleGuard). Gate pass rules open the
 * Gate Pass page's own rules sheet in place.
 */
export function HelpResources({ studentId }: HelpResourcesProps) {
  const { can } = useStudentPermissions();
  const [isRulesOpen, setIsRulesOpen] = useState(false);

  const items: Array<{ key: string; node: ReactNode }> = [];
  if (can("notices", "view")) {
    items.push({
      key: "notices",
      node: (
        <Link to="/student/notices" className={ROW_CLASSES}>
          <ResourceBody
            icon={Megaphone}
            tone="primary"
            title="Hostel Notices"
            description="Announcements and rules from your hostel"
          />
        </Link>
      ),
    });
  }
  if (can("gate_passes", "view")) {
    items.push({
      key: "gate-pass-rules",
      node: (
        <button type="button" onClick={() => setIsRulesOpen(true)} className={ROW_CLASSES}>
          <ResourceBody
            icon={ShieldCheck}
            tone="success"
            title="Gate Pass Rules"
            description="Approval, QR scans and curfew"
          />
        </button>
      ),
    });
  }
  if (can("mess", "view")) {
    items.push({
      key: "mess",
      node: (
        <Link to="/student/mess" className={ROW_CLASSES}>
          <ResourceBody
            icon={Utensils}
            tone="warning"
            title="Mess & Meals"
            description="Today's menu and meal timings"
          />
        </Link>
      ),
    });
  }
  if (can("finance", "view")) {
    items.push({
      key: "fees",
      node: (
        <Link to="/student/fees" className={ROW_CLASSES}>
          <ResourceBody
            icon={Wallet}
            tone="info"
            title="Fees & Payments"
            description="Dues, payments and receipts"
          />
        </Link>
      ),
    });
  }

  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby="help-resources-heading"
      className={cn(softCardClasses, "space-y-3 p-4 sm:p-5")}
    >
      <SectionTitle id="help-resources-heading" title="Helpful Resources" hasAccent={false} />
      <ul className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        {items.map((item) => (
          <li key={item.key} className="@container">
            {item.node}
          </li>
        ))}
      </ul>
      {can("gate_passes", "view") ? (
        <GatePassRulesSheet
          open={isRulesOpen}
          onOpenChange={setIsRulesOpen}
          studentId={studentId}
        />
      ) : null}
    </section>
  );
}
