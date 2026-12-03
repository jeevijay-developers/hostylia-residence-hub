import type { TFunction } from "i18next";

import {
  gatePassStatusMeta,
  type GatePassStatusMeta,
} from "@/components/student/gate-pass/gate-pass-status";

/**
 * Student gate-pass status presentation (tone, icons, tab bucket) with a
 * translated, parent-facing label. Unknown statuses fall back to the student
 * helper's humanised label, never the raw enum.
 */
export function parentGatePassStatus(status: string, t: TFunction): GatePassStatusMeta {
  const meta = gatePassStatusMeta(status);
  return {
    ...meta,
    label: t(`parent.gatePass.status.${status}`, { defaultValue: meta.label }),
  };
}
