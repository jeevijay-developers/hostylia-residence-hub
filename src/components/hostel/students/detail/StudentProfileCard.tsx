import { GraduationCap, KeyRound, LifeBuoy, UserRound } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate } from "@/lib/ist";
import { useStudentEmergencyContact, type StudentDetailRow } from "@/lib/student-detail";
import { displayIndianPhone } from "@/schemas/auth";

import { DETAIL_CARD, titleCase } from "./student-detail-display";
import { DetailCardHeader, DetailRow, DetailSection } from "./StudentDetailUi";

/** Whole years between a "YYYY-MM-DD" birth date and today. */
function ageFrom(dob: string): number | null {
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

/**
 * The stored student fields the header doesn't already show (phone, email,
 * admission ID, bed and join date live there), grouped into sections, plus
 * the emergency contact (the guardian flagged as one).
 */
export function StudentProfileCard({ student }: { student: StudentDetailRow }) {
  const emergencyQ = useStudentEmergencyContact(student.id);
  const emergency = emergencyQ.data;
  const age = student.date_of_birth ? ageFrom(student.date_of_birth) : null;

  return (
    <Card className={DETAIL_CARD}>
      <DetailCardHeader icon={UserRound} title="Profile" />
      <CardContent className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-x-10 xl:grid-cols-1">
        <DetailSection icon={UserRound} title="Personal">
          <DetailRow
            label="Date of birth"
            value={student.date_of_birth ? formatIstDate(student.date_of_birth) : null}
            hint={age !== null ? `${age} years` : undefined}
          />
          <DetailRow label="Gender" value={titleCase(student.gender)} />
          <DetailRow label="Minor" value={student.is_minor ? "Yes" : "No"} />
        </DetailSection>

        <DetailSection icon={GraduationCap} title="Academic">
          <DetailRow label="Institute" value={student.academic_institute} />
          <DetailRow label="Course" value={student.course_name} />
          <DetailRow label="Academic year" value={student.academic_year} />
        </DetailSection>

        <DetailSection icon={KeyRound} title="Hostel & portal">
          <DetailRow label="Admitted on" value={formatIstDate(student.created_at) || null} />
          {student.moved_out_at ? (
            <DetailRow label="Moved out on" value={formatIstDate(student.moved_out_at)} />
          ) : null}
          <DetailRow
            label="Portal access"
            value={
              student.profile_id
                ? student.portal_access_enabled
                  ? "Linked · enabled"
                  : "Linked · disabled"
                : "Not linked yet"
            }
          />
        </DetailSection>

        <DetailSection icon={LifeBuoy} title="Emergency contact">
          {emergencyQ.isLoading ? (
            <div className="py-2.5">
              <Skeleton className="h-4 w-full" />
            </div>
          ) : emergencyQ.isError ? (
            <DetailRow
              label="Contact"
              value={<span className="text-muted-foreground">Couldn't load</span>}
            />
          ) : emergency ? (
            <>
              <DetailRow
                label={titleCase(emergency.relationship) ?? "Contact"}
                value={emergency.name}
              />
              <DetailRow label="Phone" value={displayIndianPhone(emergency.phone)} />
            </>
          ) : (
            <DetailRow
              label="Contact"
              value={null}
              hint="No guardian marked as emergency contact"
            />
          )}
        </DetailSection>
      </CardContent>
    </Card>
  );
}
