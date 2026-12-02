import {
  Cake,
  CalendarDays,
  DoorOpen,
  GraduationCap,
  Hash,
  KeyRound,
  LifeBuoy,
  Mail,
  Notebook,
  Phone,
  School,
  UserRound,
  Users,
} from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate } from "@/lib/ist";
import { useStudentEmergencyContact, type StudentDetailRow } from "@/lib/student-detail";
import { displayIndianPhone } from "@/schemas/auth";

import { DETAIL_CARD, titleCase } from "./student-detail-display";
import { DetailCardHeader, DetailInfo } from "./StudentDetailUi";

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

/** Every stored student field, plus the emergency contact (the guardian flagged as one). */
export function StudentProfileCard({ student }: { student: StudentDetailRow }) {
  const emergencyQ = useStudentEmergencyContact(student.id);
  const emergency = emergencyQ.data;
  const age = student.date_of_birth ? ageFrom(student.date_of_birth) : null;

  return (
    <Card className={DETAIL_CARD}>
      <DetailCardHeader icon={UserRound} title="Profile" />
      <CardContent className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 md:grid-cols-1">
        <DetailInfo icon={Hash} label="Admission ID" value={student.admission_number} />
        <DetailInfo
          icon={Phone}
          label="Phone"
          value={student.phone ? displayIndianPhone(student.phone) : null}
        />
        <DetailInfo icon={Mail} label="Email" value={student.email} />
        <DetailInfo
          icon={Cake}
          label="Date of birth"
          value={student.date_of_birth ? formatIstDate(student.date_of_birth) : null}
          hint={age !== null ? `${age} years` : undefined}
        />
        <DetailInfo icon={UserRound} label="Gender" value={titleCase(student.gender)} />
        <DetailInfo icon={Users} label="Minor" value={student.is_minor ? "Yes" : "No"} />
        <DetailInfo icon={School} label="Institute" value={student.academic_institute} />
        <DetailInfo icon={Notebook} label="Course" value={student.course_name} />
        <DetailInfo icon={GraduationCap} label="Academic year" value={student.academic_year} />
        <DetailInfo
          icon={CalendarDays}
          label="Admitted on"
          value={formatIstDate(student.created_at) || null}
        />
        {student.moved_out_at ? (
          <DetailInfo
            icon={DoorOpen}
            label="Moved out on"
            value={formatIstDate(student.moved_out_at)}
          />
        ) : null}
        <DetailInfo
          icon={KeyRound}
          label="Portal access"
          value={
            student.profile_id
              ? student.portal_access_enabled
                ? "Linked · enabled"
                : "Linked · disabled"
              : "Not linked yet"
          }
        />
        <DetailInfo
          icon={LifeBuoy}
          label="Emergency contact"
          value={
            emergencyQ.isLoading ? (
              <Skeleton className="mt-1 h-4 w-32" />
            ) : emergencyQ.isError ? (
              <span className="text-muted-foreground">Couldn't load</span>
            ) : emergency ? (
              `${emergency.name} · ${displayIndianPhone(emergency.phone)}`
            ) : null
          }
          hint={emergency?.relationship ?? undefined}
        />
      </CardContent>
    </Card>
  );
}
