import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  BedDouble,
  CalendarCheck,
  FileSignature,
  History,
  IndianRupee,
  MessageSquareWarning,
  RotateCw,
  ShieldCheck,
  UserX,
  type LucideIcon,
} from "lucide-react";

import { usePageChrome } from "@/components/dashboard/PageChromeContext";
import { RecordPaymentDialog } from "@/components/hostel/students/RecordPaymentDialog";
import { RejectStudentDialog } from "@/components/hostel/students/RejectStudentDialog";
import { StaffGiveNoticeDialog } from "@/components/hostel/students/StaffGiveNoticeDialog";
import { StudentFormDialog } from "@/components/hostel/students/StudentFormDialog";
import { AgreementViewer } from "@/components/students/AgreementViewer";
import { GuardianCard } from "@/components/students/GuardianCard";
import { KycStatus } from "@/components/students/KycStatus";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  currentStay,
  invalidateStudentDetail,
  useStudentAllocations,
  useStudentAttendance,
  useStudentComplaints,
  useStudentDepositLedger,
  useStudentDetail,
  useStudentInvoices,
  useStudentKycDocs,
  useStudentPayments,
} from "@/lib/student-detail";
import {
  studentListLink,
  useStudentDetailPermissions,
  type StudentDetailArea,
} from "@/lib/student-detail-access";
import { useStudentsRealtime } from "@/lib/student-realtime";

import { StudentActivityPanel } from "./StudentActivityPanel";
import { StudentAttendancePanel } from "./StudentAttendancePanel";
import { StudentComplaintsPanel } from "./StudentComplaintsPanel";
import { StudentDetailHeader, type StudentDetailDialogKind } from "./StudentDetailHeader";
import { StudentDetailKpis } from "./StudentDetailKpis";
import { StudentFeesPanel } from "./StudentFeesPanel";
import { StudentProfileCard } from "./StudentProfileCard";
import { StudentStaysPanel } from "./StudentStaysPanel";
import { DETAIL_CARD, summarizeKyc, useOpenOnStudentProperty } from "./student-detail-display";

type DetailTab = "overview" | "kyc" | "agreement" | "stays" | "fees" | "attendance" | "complaints";

const TAB_META: Record<DetailTab, { label: string; icon: LucideIcon }> = {
  overview: { label: "Activity", icon: History },
  kyc: { label: "KYC", icon: ShieldCheck },
  agreement: { label: "Agreement", icon: FileSignature },
  stays: { label: "Stays", icon: BedDouble },
  fees: { label: "Fees", icon: IndianRupee },
  attendance: { label: "Attendance", icon: CalendarCheck },
  complaints: { label: "Complaints", icon: MessageSquareWarning },
};

function BackLink({ area }: { area: StudentDetailArea }) {
  // Where the shell's top bar already has a back arrow (Warden), skip the in-page one.
  const { hideTitle } = usePageChrome();
  if (hideTitle) return null;
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 rounded-xl">
      <Link {...studentListLink(area)}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to students
      </Link>
    </Button>
  );
}

/** sr-only screen heading while the profile (whose header holds the name <h1>) loads. */
function LoadingHeading() {
  const { hideTitle } = usePageChrome();
  return hideTitle ? <h1 className="sr-only">Student details</h1> : null;
}

function StudentDetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading student">
      <Skeleton className="h-52 w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <Skeleton className="h-96 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    </div>
  );
}

function StateCard({
  icon: Icon,
  title,
  description,
  onRetry,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  onRetry?: () => void;
}) {
  return (
    <Card className={DETAIL_CARD}>
      <CardContent className="flex flex-col items-center px-6 py-14 text-center" role="alert">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-lg font-semibold text-foreground">{title}</h1>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
        {onRetry ? (
          <Button variant="outline" className="mt-5 h-10 rounded-xl lg:h-9" onClick={onRetry}>
            <RotateCw className="h-4 w-4" aria-hidden="true" /> Try again
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * One student's profile for every staff area (Admin, Warden, Accountant):
 * header with lifecycle actions, KPIs, profile + guardians, and tabs for
 * activity, KYC, agreement, stays, fees, attendance and complaints. What is
 * shown and offered follows `useStudentDetailPermissions(area)` — UI gating
 * only; every action is re-checked server-side and RLS decides what loads.
 */
export function StudentDetailWorkspace({
  area,
  studentId,
}: {
  area: StudentDetailArea;
  studentId: string;
}) {
  const qc = useQueryClient();
  const { permissions, isLoading: permsLoading } = useStudentDetailPermissions(area);
  const studentQ = useStudentDetail(studentId);
  const student = studentQ.data ?? null;
  const propertyId = student?.property_id ?? "";
  useStudentsRealtime(student?.property_id);

  const [dialog, setDialog] = useState<StudentDetailDialogKind | null>(null);
  const [tab, setTab] = useState<DetailTab>("overview");

  const ready = student !== null && !permsLoading;
  const allocationsQ = useStudentAllocations(studentId);
  const kycQ = useStudentKycDocs(studentId, ready && permissions.canViewKyc);
  const invoicesQ = useStudentInvoices(studentId, ready && permissions.canViewDues);
  const paymentsQ = useStudentPayments(studentId, propertyId, ready && permissions.canViewPayments);
  // Only needed on the Fees tab.
  const depositQ = useStudentDepositLedger(
    studentId,
    ready && permissions.canViewPayments && tab === "fees",
  );
  const attendanceQ = useStudentAttendance(
    studentId,
    propertyId,
    ready && permissions.canViewAttendance,
  );
  const complaintsQ = useStudentComplaints(studentId, ready && permissions.canViewComplaints);
  const openOnProperty = useOpenOnStudentProperty(area, propertyId);

  if (studentQ.isLoading || permsLoading) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <BackLink area={area} />
        <LoadingHeading />
        <StudentDetailSkeleton />
      </div>
    );
  }
  if (studentQ.isError) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <BackLink area={area} />
        <StateCard
          icon={UserX}
          title="We couldn't load this student"
          description="Something went wrong while loading the profile. Check your connection and try again."
          onRetry={() => void studentQ.refetch()}
        />
      </div>
    );
  }
  if (!student) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <BackLink area={area} />
        <StateCard
          icon={UserX}
          title="Student not found"
          description="This student doesn't exist, was permanently deleted, or isn't in a property you have access to."
        />
      </div>
    );
  }

  const isArchived = student.deleted_at !== null;
  const stay = currentStay(allocationsQ.data);
  const kyc = permissions.canViewKyc && kycQ.data ? summarizeKyc(kycQ.data) : null;
  const duesPaise = permissions.canViewDues ? (invoicesQ.data?.duesPaise ?? null) : null;
  const refresh = () => invalidateStudentDetail(qc, student.id, student.property_id);
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const tabs: DetailTab[] = [
    "overview",
    ...(permissions.canViewKyc ? (["kyc"] as const) : []),
    "agreement",
    "stays",
    ...(permissions.canViewDues || permissions.canViewPayments ? (["fees"] as const) : []),
    ...(permissions.canViewAttendance ? (["attendance"] as const) : []),
    ...(permissions.canViewComplaints ? (["complaints"] as const) : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : "overview";
  const isTab = (v: string): v is DetailTab => (tabs as string[]).includes(v);

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <BackLink area={area} />

      <StudentDetailHeader
        student={student}
        area={area}
        permissions={permissions}
        stay={stay}
        allocationsReady={allocationsQ.isSuccess}
        kyc={kyc}
        duesPaise={duesPaise}
        onOpenDialog={setDialog}
      />

      <StudentDetailKpis
        permissions={permissions}
        stay={stay}
        staysLoading={allocationsQ.isLoading}
        invoicesQ={invoicesQ}
        paymentsQ={paymentsQ}
        attendanceQ={attendanceQ}
        kycQ={kycQ}
      />

      {/* Profile + guardians on the left; the tabs card stretches to the same height. */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 sm:gap-5">
          <StudentProfileCard student={student} />
          <GuardianCard
            studentId={student.id}
            canEdit={permissions.canEditGuardian && !isArchived}
          />
        </div>

        <Card className={`min-w-0 overflow-hidden ${DETAIL_CARD}`}>
          <CardContent className="p-0">
            <Tabs value={activeTab} onValueChange={(v) => isTab(v) && setTab(v)}>
              <div className="border-b border-border/70 px-4 pt-4 sm:px-5">
                <TabsList className="flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-none bg-transparent p-0 [scrollbar-width:none] md:flex-wrap md:overflow-visible">
                  {tabs.map((t) => {
                    const Icon = TAB_META[t].icon;
                    return (
                      <TabsTrigger
                        key={t}
                        value={t}
                        className="-mb-px min-h-11 shrink-0 gap-1.5 rounded-none border-b-2 border-transparent px-3 py-2.5 text-muted-foreground shadow-none hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {TAB_META[t].label}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </div>

              <TabsContent value="overview" className="mt-0 p-4 sm:p-5">
                <StudentActivityPanel
                  student={student}
                  allocations={allocationsQ.data ?? []}
                  invoices={invoicesQ.data?.rows ?? []}
                  payments={paymentsQ.data?.rows ?? []}
                  complaints={complaintsQ.data?.rows ?? []}
                  isLoading={
                    allocationsQ.isLoading ||
                    (permissions.canViewDues && invoicesQ.isLoading) ||
                    (permissions.canViewPayments && paymentsQ.isLoading) ||
                    (permissions.canViewComplaints && complaintsQ.isLoading)
                  }
                />
              </TabsContent>
              {tabs.includes("kyc") ? (
                <TabsContent value="kyc" className="mt-0 p-4 sm:p-5">
                  <KycStatus
                    studentId={student.id}
                    canReview={permissions.canReviewKyc && !isArchived}
                  />
                </TabsContent>
              ) : null}
              <TabsContent value="agreement" className="mt-0 p-4 sm:p-5">
                <AgreementViewer studentId={student.id} readOnly />
              </TabsContent>
              <TabsContent value="stays" className="mt-0 p-4 sm:p-5">
                <StudentStaysPanel allocationsQ={allocationsQ} permissions={permissions} />
              </TabsContent>
              {tabs.includes("fees") ? (
                <TabsContent value="fees" className="mt-0 p-4 sm:p-5">
                  <StudentFeesPanel
                    area={area}
                    permissions={permissions}
                    isArchived={isArchived}
                    invoicesQ={invoicesQ}
                    paymentsQ={paymentsQ}
                    depositQ={depositQ}
                    onRecordPayment={() => setDialog("payment")}
                    onAddCharge={() => setDialog("edit")}
                    onNavigateToProperty={openOnProperty}
                  />
                </TabsContent>
              ) : null}
              {tabs.includes("attendance") ? (
                <TabsContent value="attendance" className="mt-0 p-4 sm:p-5">
                  <StudentAttendancePanel
                    area={area}
                    attendanceQ={attendanceQ}
                    onNavigateToProperty={openOnProperty}
                  />
                </TabsContent>
              ) : null}
              {tabs.includes("complaints") ? (
                <TabsContent value="complaints" className="mt-0 p-4 sm:p-5">
                  <StudentComplaintsPanel
                    area={area}
                    complaintsQ={complaintsQ}
                    onNavigateToProperty={openOnProperty}
                  />
                </TabsContent>
              ) : null}
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {/* Mounted only while open, so closed dialogs run none of their queries. */}
      {dialog === "edit" && permissions.canEdit ? (
        <StudentFormDialog
          open
          onOpenChange={closeDialog}
          mode="edit"
          tenantId={student.tenant_id}
          propertyId={student.property_id}
          studentId={student.id}
          permissions={permissions}
          onDone={refresh}
        />
      ) : null}
      {dialog === "payment" && permissions.canRecordPayment ? (
        <RecordPaymentDialog
          open
          onOpenChange={closeDialog}
          studentId={student.id}
          studentName={student.full_name}
          onDone={refresh}
        />
      ) : null}
      {dialog === "reject" && permissions.canChangeStatus ? (
        <RejectStudentDialog
          open
          onOpenChange={closeDialog}
          studentId={student.id}
          studentName={student.full_name}
          onDone={refresh}
        />
      ) : null}
      {dialog === "notice" && permissions.canMoveOut && stay ? (
        <StaffGiveNoticeDialog
          open
          onOpenChange={closeDialog}
          allocationId={stay.id}
          studentName={student.full_name}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}
