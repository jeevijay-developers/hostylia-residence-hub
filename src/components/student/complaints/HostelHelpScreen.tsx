import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { ClipboardList, Headset, LayoutGrid, MessageSquarePlus } from "lucide-react";

import helpBanner from "@/assets/illustrations/help-banner.webp";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { HeroBanner } from "@/components/student/ui";
import { cn } from "@/lib/utils";
import type { StudentSelf } from "./create-complaint";
import { HelpFaq } from "./help/HelpFaq";
import { HelpResources } from "./help/HelpResources";
import { helpShortcutTileClasses } from "./help/help-shortcut";
import { HelpShortcutTileBody } from "./help/HelpShortcutTile";
import { HostelContactCard } from "./help/HostelContactCard";
import { useComplaintWriteAccess } from "./queries";

export interface HostelHelpScreenProps {
  student: StudentSelf;
}

/**
 * Hostel Help: real destinations only. The mockup's "User Guides" / "Video
 * Tutorials" tiles have no content in this product, so the shortcuts go to
 * the complaint form, the student's complaints and the contact card below.
 */
export function HostelHelpScreen({ student }: HostelHelpScreenProps) {
  // Same cached hook (and key) the route boundary already ran.
  const access = useComplaintWriteAccess(student.id);
  const canRaise = !access.isLoading && access.canWrite;
  const contactRef = useRef<HTMLDivElement>(null);

  const showContact = () => {
    const el = contactRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.focus({ preventScroll: true });
  };

  return (
    // Desktop (`lg`): banner, FAQ and resources in the main column; shortcuts
    // and the hostel contact card in the side column. Phones keep banner,
    // shortcuts, FAQ, resources, contact via `order-*`.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">Hostel Help</h1>

      <div className={parentColumnClasses.main}>
        <HeroBanner
          className="order-1 lg:order-none"
          variant="soft"
          tone="primary"
          title="How can we help you?"
          description="Find answers, raise a request or contact the hostel team."
          artwork={{
            src: helpBanner,
            width: 720,
            height: 474,
            className: "w-1/2 sm:w-2/5",
          }}
        />

        <div className="order-3 lg:order-none">
          <HelpFaq propertyId={student.property_id} access={access} />
        </div>

        <div className="order-4 empty:hidden lg:order-none">
          <HelpResources studentId={student.id} />
        </div>
      </div>

      <div className={parentColumnClasses.side}>
        <nav aria-label="Help shortcuts" className="order-2 lg:order-none">
          <ul className="grid grid-cols-3 gap-2 sm:gap-3">
            <li>
              {canRaise ? (
                <Link
                  to="/student/complaints"
                  search={{ new: true }}
                  className={helpShortcutTileClasses("primary")}
                >
                  <HelpShortcutTileBody
                    icon={MessageSquarePlus}
                    tone="primary"
                    title="Raise a Complaint"
                    description="Report an issue in your hostel"
                  />
                </Link>
              ) : (
                <Link
                  to="/student/complaints/categories"
                  className={helpShortcutTileClasses("primary")}
                >
                  <HelpShortcutTileBody
                    icon={LayoutGrid}
                    tone="primary"
                    title="Categories"
                    description="See what you can report"
                  />
                </Link>
              )}
            </li>
            <li>
              <Link to="/student/complaints/my" className={helpShortcutTileClasses("warning")}>
                <HelpShortcutTileBody
                  icon={ClipboardList}
                  tone="warning"
                  title="My Complaints"
                  description="Track status and replies"
                />
              </Link>
            </li>
            <li>
              <button
                type="button"
                onClick={showContact}
                className={helpShortcutTileClasses("violet")}
              >
                <HelpShortcutTileBody
                  icon={Headset}
                  tone="violet"
                  title="Contact Hostel"
                  description="Reach the hostel office"
                />
              </button>
            </li>
          </ul>
        </nav>

        <div
          ref={contactRef}
          tabIndex={-1}
          className="order-5 scroll-mt-4 rounded-2xl focus:outline-none lg:order-none"
        >
          <HostelContactCard propertyId={student.property_id} canRaise={canRaise} />
        </div>
      </div>
    </div>
  );
}
