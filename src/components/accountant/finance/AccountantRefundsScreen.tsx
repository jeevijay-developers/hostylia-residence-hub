import { useState } from "react";

import { RefundHistoryPanel } from "@/components/finance/RefundHistoryPanel";
import { RefundRequestForm } from "@/components/finance/RefundRequestForm";
import { SegmentedTabs } from "@/components/student/ui";
import { cn } from "@/lib/utils";

type RefundsTab = "history" | "new";

const TABS = [
  { value: "history", label: "Refund history" },
  { value: "new", label: "New refund" },
] as const satisfies ReadonlyArray<{ value: RefundsTab; label: string }>;

/**
 * Accountant Refunds: the refund request form + this property's refund history (with gateway
 * processing — `canProcess`, exactly as before). Maker-checker is unchanged: a request is
 * created PENDING_APPROVAL and a different user (Hostel Admin) approves it; this screen never
 * approves.
 *
 * Phones (below md): a two-tab switch (History first — following up approved / processing
 * refunds is the frequent job) so the long form doesn't push the list off-screen. Both panels
 * stay mounted, so a half-filled form survives a tab switch. md–2xl: both panels stacked, history
 * first and the form capped to a readable width; side by side from 2xl (beside the sidebar a
 * narrower history column would squeeze its table).
 */
export function AccountantRefundsScreen({ propertyId }: { propertyId: string }) {
  const [tab, setTab] = useState<RefundsTab>("history");
  return (
    <>
      <SegmentedTabs
        className="md:hidden"
        label="Refunds view"
        value={tab}
        onValueChange={setTab}
        items={TABS}
      />
      <div className="grid gap-5 2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] 2xl:items-start">
        <div
          className={cn("min-w-0 md:max-w-2xl 2xl:max-w-none", tab !== "new" && "max-md:hidden")}
        >
          <RefundRequestForm propertyId={propertyId} fitPaymentPickerToPhone />
        </div>
        <div
          className={cn(
            "min-w-0 md:order-first 2xl:order-none",
            tab !== "history" && "max-md:hidden",
          )}
        >
          <RefundHistoryPanel propertyId={propertyId} canProcess filtersInSheet />
        </div>
      </div>
    </>
  );
}
