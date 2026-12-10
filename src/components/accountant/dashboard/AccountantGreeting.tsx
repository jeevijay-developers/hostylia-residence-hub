import { BriefGreeting } from "@/components/warden/brief/BriefGreeting";

/**
 * Dashboard greeting — the Warden Daily Brief's BriefGreeting with the
 * accountant's lead line, so the two staff homes look the same: "hero" (phones
 * / tablets: date eyebrow, "Good Morning, <first name>", one-line lead) or
 * "inline" (desktop, lg+: one modest line with the date chip on the right).
 * No property pill (an Accountant works in one property). Visual only — the
 * screen's sr-only <h1> comes from AccountantScreen.
 */
export function AccountantGreeting({ variant = "hero" }: { variant?: "hero" | "inline" }) {
  return <BriefGreeting variant={variant} lead="Here's how collections are looking today" />;
}
