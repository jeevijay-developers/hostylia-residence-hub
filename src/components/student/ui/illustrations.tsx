/**
 * Small decorative line illustrations for the student screens. They draw only
 * with `currentColor` (strokes + low-opacity fills), so the caller sets the
 * colour with a token class (`text-primary`, or inherit `primary-foreground`
 * inside a solid HeroBanner). Always aria-hidden — never carry meaning.
 */

interface IllustrationProps {
  className?: string;
}

const SVG_PROPS = {
  "aria-hidden": true,
  focusable: "false",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  xmlns: "http://www.w3.org/2000/svg",
} as const;

/** Calendar with a person badge and a sparkle (Home "Monthly Attendance" card). */
export function CalendarIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 140 110" className={className} {...SVG_PROPS}>
      <ellipse
        cx="70"
        cy="72"
        rx="64"
        ry="30"
        fill="currentColor"
        fillOpacity={0.08}
        stroke="none"
      />
      <rect
        x="30"
        y="24"
        width="72"
        height="64"
        rx="10"
        fill="currentColor"
        fillOpacity={0.06}
        strokeWidth={3}
      />
      <path d="M30 40h72" strokeWidth={3} />
      <path d="M48 16v14M84 16v14" strokeWidth={4} />
      <g fill="currentColor" fillOpacity={0.28} stroke="none">
        <rect x="40" y="48" width="11" height="8" rx="2" />
        <rect x="56" y="48" width="11" height="8" rx="2" />
        <rect x="72" y="48" width="11" height="8" rx="2" />
        <rect x="40" y="62" width="11" height="8" rx="2" />
        <rect x="56" y="62" width="11" height="8" rx="2" />
      </g>
      <circle cx="98" cy="80" r="16" fill="currentColor" stroke="none" />
      <circle cx="98" cy="75" r="4.5" className="stroke-card" strokeWidth={2.5} />
      <path d="M90 88c1.5-5 4.5-7 8-7s6.5 2 8 7" className="stroke-card" strokeWidth={2.5} />
      <path d="M112 14l-4 8M122 22l-8 4M120 34h-7" strokeWidth={2.5} />
    </svg>
  );
}

/** Curled receipt scroll with rupee marks and text lines (Fees total-due hero). */
export function ReceiptIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 120 110" className={className} {...SVG_PROPS}>
      <path
        d="M34 24H92V76H84a9 9 0 0 0 0 18H44a10 10 0 0 1-10-10Z"
        fill="currentColor"
        fillOpacity={0.12}
        strokeWidth={3}
      />
      <path
        d="M84 76h16a9 9 0 0 1 0 18H84"
        fill="currentColor"
        fillOpacity={0.25}
        strokeWidth={3}
      />
      <rect
        x="26"
        y="12"
        width="74"
        height="12"
        rx="6"
        fill="currentColor"
        fillOpacity={0.25}
        strokeWidth={3}
      />
      <path d="M46 32h12M46 37h12M48 32c7 0 7 9 0 9l7 8" strokeWidth={2.5} />
      <path d="M64 32h12M64 37h12M66 32c7 0 7 9 0 9l7 8" strokeWidth={2.5} />
      <path d="M46 60h34M46 68h26" strokeWidth={3} strokeOpacity={0.7} />
    </svg>
  );
}

/** Hostel gate scene: guard booth, barrier arm, gate bars, trees and a cloud (Gate Pass heroes). */
export function GateIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 180 100" className={className} {...SVG_PROPS}>
      <path
        d="M118 22a8 8 0 0 1 15-3 6 6 0 0 1 9 5h-24z"
        fill="currentColor"
        fillOpacity={0.15}
        stroke="none"
      />
      <circle cx="18" cy="70" r="14" fill="currentColor" fillOpacity={0.16} stroke="none" />
      <circle cx="160" cy="54" r="16" fill="currentColor" fillOpacity={0.16} stroke="none" />
      <circle cx="172" cy="70" r="12" fill="currentColor" fillOpacity={0.2} stroke="none" />
      <path d="M4 92h172" strokeWidth={2.5} />
      <path d="M34 34h40l-4-8H38z" fill="currentColor" fillOpacity={0.3} strokeWidth={2.5} />
      <rect
        x="38"
        y="34"
        width="32"
        height="58"
        rx="2"
        fill="currentColor"
        fillOpacity={0.1}
        strokeWidth={2.5}
      />
      <rect x="44" y="42" width="9" height="11" rx="1.5" strokeWidth={2} />
      <rect x="56" y="42" width="9" height="11" rx="1.5" strokeWidth={2} />
      <path d="M74 64h58" strokeWidth={4} strokeDasharray="6 5" />
      <path d="M74 60v32" strokeWidth={3} />
      <rect x="132" y="38" width="30" height="54" rx="2" strokeWidth={2.5} />
      <path d="M140 38v54M148 38v54M155 38v54" strokeWidth={2} />
    </svg>
  );
}
