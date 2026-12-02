import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Headset, Mail, MessageSquarePlus, Phone, RotateCw } from "lucide-react";

import { toneSurfaceClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { telHref, useHostelContact } from "./queries";

export interface HostelContactCardProps {
  propertyId: string;
  /** Student may raise complaints (fallback channel when the hostel has no phone/email). */
  canRaise: boolean;
}

const BUTTON_CLASSES = "min-h-11 w-full rounded-xl sm:w-auto";

/**
 * "Still need help?" — the hostel office's own phone / email (properties row,
 * readable by its students). Students cannot read staff profiles, so when the
 * hostel has no contact details on file the fallback is a complaint, whose
 * thread reaches the assigned warden and the hostel admin.
 */
export function HostelContactCard({ propertyId, canRaise }: HostelContactCardProps) {
  const contactQ = useHostelContact(propertyId);
  const contact = contactQ.data;
  const hasDirectContact = !!contact && (!!contact.phone || !!contact.email);

  let description: ReactNode;
  let actions: ReactNode;

  if (contactQ.isLoading) {
    description = <Skeleton className="mt-1 h-4 w-48 max-w-full" />;
    actions = <Skeleton className="h-11 w-full rounded-xl sm:w-36" />;
  } else if (contactQ.isError) {
    description = (
      <span role="alert" className="flex items-center gap-1.5">
        <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        We couldn&apos;t load your hostel&apos;s contact details.
      </span>
    );
    actions = (
      <Button
        type="button"
        variant="outline"
        className={BUTTON_CLASSES}
        onClick={() => void contactQ.refetch()}
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Try again
      </Button>
    );
  } else if (contact && hasDirectContact) {
    description = (
      <>
        Reach the {contact.name} office directly.
        {contact.phone ? (
          <span className="mt-1 block font-medium text-foreground">{contact.phone}</span>
        ) : null}
        {contact.email ? (
          <span className="mt-0.5 block break-all font-medium text-foreground">
            {contact.email}
          </span>
        ) : null}
      </>
    );
    actions = (
      <>
        {contact.phone ? (
          <Button asChild className={BUTTON_CLASSES}>
            <a
              href={telHref(contact.phone)}
              aria-label={`Call Now, hostel office ${contact.phone}`}
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call Now
            </a>
          </Button>
        ) : null}
        {contact.email ? (
          <Button
            asChild
            variant={contact.phone ? "outline" : "default"}
            className={BUTTON_CLASSES}
          >
            <a
              href={`mailto:${contact.email}`}
              aria-label={`Email the hostel office at ${contact.email}`}
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              Email
            </a>
          </Button>
        ) : null}
      </>
    );
  } else if (canRaise) {
    description =
      "Your hostel hasn't added a phone number or email yet. Raise a complaint and the warden or hostel admin will reply on it.";
    actions = (
      <Button asChild className={BUTTON_CLASSES}>
        <Link to="/student/complaints" search={{ new: true }}>
          <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
          Raise a Complaint
        </Link>
      </Button>
    );
  } else {
    description =
      "Your hostel hasn't added a phone number or email yet. Please speak to your warden or the hostel office.";
    actions = null;
  }

  return (
    <section
      aria-labelledby="help-contact-heading"
      className={cn(
        "flex flex-col gap-4 rounded-2xl border p-4 sm:flex-row sm:items-center sm:p-5",
        toneSurfaceClasses.primary,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Headset className="mt-0.5 h-7 w-7 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2
            id="help-contact-heading"
            className="font-display text-base font-bold tracking-tight text-foreground"
          >
            Still need help?
          </h2>
          <div className="mt-0.5 text-sm text-muted-foreground">{description}</div>
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-col gap-2 min-[400px]:flex-row">{actions}</div>
      ) : null}
    </section>
  );
}
