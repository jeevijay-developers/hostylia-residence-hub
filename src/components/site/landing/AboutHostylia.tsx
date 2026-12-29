import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { Building2, GraduationCap, Info, Users } from "lucide-react";
import { IconTile, MarketingHeading } from "@/components/site/marketing/MarketingPrimitives";

const audiences: { icon: LucideIcon; title: string; desc: string }[] = [
  {
    icon: Building2,
    title: "Owners & staff",
    desc: "Manage rooms, residents, fees, attendance, complaints and gate passes.",
  },
  {
    icon: GraduationCap,
    title: "Students",
    desc: "Pay fees, request gate passes, raise complaints and read notices.",
  },
  {
    icon: Users,
    title: "Parents",
    desc: "Follow their child's fees, attendance and hostel updates.",
  },
];

/**
 * Plain-text statement of what the app is and how Google sign-in data is used.
 * Google's OAuth branding review reads the home page for both, and for the app
 * name as text (the header shows it only as an image), so keep all three here.
 */
export function AboutHostylia() {
  return (
    <section id="about-hostylia" className="bg-background py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-4 md:px-6">
        <MarketingHeading
          chip="About the app"
          chipIcon={Info}
          title="What is Hostylia?"
          desc="Hostylia is a hostel management app for the web and mobile. Hostels, PGs and boarding schools use it to run daily operations and keep staff, students and parents connected."
        />

        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {audiences.map((a) => (
            <li
              key={a.title}
              className="flex items-start gap-4 rounded-3xl border border-brand-green/10 bg-card p-6 shadow-card-ambient"
            >
              <IconTile icon={a.icon} />
              <div className="min-w-0">
                <h3 className="text-lg font-extrabold text-foreground">{a.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{a.desc}</p>
              </div>
            </li>
          ))}
        </ul>

        <p className="mx-auto mt-8 max-w-3xl text-center text-sm leading-relaxed text-muted-foreground">
          If you sign in with Google, Hostylia uses your name, email address and profile picture
          only to sign you in to your Hostylia account and show your profile. Read our{" "}
          <Link to="/privacy" className="font-semibold text-brand-green hover:underline">
            Privacy Policy
          </Link>{" "}
          and{" "}
          <Link to="/terms" className="font-semibold text-brand-green hover:underline">
            Terms
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
