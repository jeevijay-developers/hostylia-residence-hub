import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Building2,
  CalendarCheck,
  CircleCheck,
  CircleHelp,
  CircleDot,
  Clock,
  Flame,
  Hourglass,
  Loader,
  LogIn,
  MessageSquareWarning,
  Minus,
  ReceiptIndianRupee,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import {
  SUPPORT_TICKET_CATEGORY_LABELS,
  SUPPORT_TICKET_STATUS_LABELS,
  supportTicketCategorySchema,
  supportTicketPrioritySchema,
  supportTicketStatusSchema,
} from "@/schemas/support-ticket";

/**
 * Labels, icons and semantic tones for support tickets as the Hostel Admin sees them. The labels
 * come from the shared schema maps; only the tone / icon (and the admin's own wording for
 * WAITING_FOR_ADMIN, which means "waiting for you") are added here.
 */
export interface SupportMeta {
  label: string;
  icon: LucideIcon;
  className: string;
}

const SUCCESS = "bg-success/10 text-success";
const WARNING = "bg-warning/10 text-warning";
const INFO = "bg-info/10 text-info";
const DANGER = "bg-destructive/10 text-destructive";
const MUTED = "bg-muted text-muted-foreground";
const PRIMARY = "bg-primary/10 text-primary";

const CATEGORY_ICON: Record<string, { icon: LucideIcon; className: string }> = {
  TECHNICAL_ISSUE: { icon: Wrench, className: MUTED },
  LOGIN_AUTH: { icon: LogIn, className: INFO },
  FINANCE_BILLING: { icon: ReceiptIndianRupee, className: PRIMARY },
  GATE_PASS: { icon: Building2, className: INFO },
  ATTENDANCE: { icon: CalendarCheck, className: PRIMARY },
  COMPLAINTS: { icon: MessageSquareWarning, className: WARNING },
  REPORTS: { icon: BarChart3, className: INFO },
  STUDENT_MANAGEMENT: { icon: Users, className: PRIMARY },
  OTHER: { icon: CircleHelp, className: MUTED },
};

const PRIORITY: Record<string, SupportMeta> = {
  LOW: { label: "Low", icon: ArrowDown, className: MUTED },
  MEDIUM: { label: "Medium", icon: Minus, className: INFO },
  HIGH: { label: "High", icon: ArrowUp, className: WARNING },
  URGENT: { label: "Urgent", icon: Flame, className: DANGER },
};

const STATUS: Record<string, { icon: LucideIcon; className: string }> = {
  OPEN: { icon: CircleDot, className: WARNING },
  IN_PROGRESS: { icon: Loader, className: INFO },
  WAITING_FOR_ADMIN: { icon: Hourglass, className: DANGER },
  RESOLVED: { icon: CircleCheck, className: SUCCESS },
  CLOSED: { icon: CircleCheck, className: MUTED },
};

export function supportCategoryMeta(category: string): SupportMeta {
  const parsed = supportTicketCategorySchema.safeParse(category);
  const label = parsed.success ? SUPPORT_TICKET_CATEGORY_LABELS[parsed.data] : category;
  const m = CATEGORY_ICON[category] ?? { icon: CircleHelp, className: MUTED };
  return { label, ...m };
}

export function supportPriorityMeta(priority: string): SupportMeta {
  return PRIORITY[priority] ?? { label: priority, icon: Minus, className: MUTED };
}

/** On the Hostel Admin's side, WAITING_FOR_ADMIN means the support team is waiting for them. */
export function supportStatusLabel(status: string): string {
  if (status === "WAITING_FOR_ADMIN") return "Waiting for you";
  const parsed = supportTicketStatusSchema.safeParse(status);
  return parsed.success ? SUPPORT_TICKET_STATUS_LABELS[parsed.data] : status;
}

export function supportStatusMeta(status: string): SupportMeta {
  const m = STATUS[status] ?? { icon: Clock, className: MUTED };
  return { label: supportStatusLabel(status), ...m };
}

/** "#TK-1A2B3C": the short reference shown for a ticket (first six characters of its id). */
export function ticketReference(id: string): string {
  return `#TK-${id.slice(0, 6).toUpperCase()}`;
}

export const SUPPORT_PRIORITIES = supportTicketPrioritySchema.options;
export const SUPPORT_STATUSES = supportTicketStatusSchema.options;
