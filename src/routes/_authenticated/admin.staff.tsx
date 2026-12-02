import { Fragment, useMemo, useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Ban,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Clock,
  Loader2,
  Mail,
  Pencil,
  Search,
  Trash2,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";

import {
  FeatureAccessPanel,
  StaffRolePill,
  StaffStatusPill,
} from "@/components/admin/staff/StaffPermissionViews";
import {
  StaffFormDialog,
  type ActiveContacts,
  type StaffFormValues,
} from "@/components/admin/staff/StaffFormDialog";
import {
  isStaffRole,
  permissionSummary,
  staffStatus,
  type StaffRow,
  type StaffStatus,
} from "@/components/admin/staff/staff-permissions";
import { ModuleCardTitle, ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteStaff,
  inviteStaff,
  listStaff,
  resendStaffInvite,
  revokeStaff,
  updateStaff,
} from "@/lib/admin-staff.functions";
import { avatarTone, initials } from "@/lib/property-finance";
import { useResolvedRole } from "@/lib/user-role";
import { cn, getErrorMessage } from "@/lib/utils";
import { buildWardenPermissionsPayload } from "@/lib/warden-permissions";
import { displayIndianPhone } from "@/schemas/auth";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/staff")({
  head: () => ({ meta: [{ title: "Staff — Hostylia" }] }),
  component: AdminStaffPage,
});

const DUPLICATE_MESSAGES = [
  "This mobile number is already registered.",
  "This email is already registered.",
];

const STATUS_ORDER: Record<StaffStatus, number> = { ACTIVE: 0, INVITED: 1, REVOKED: 2 };

type SortKey = "name" | "status";

function useBlocks(propertyId: string | null | undefined) {
  return useQuery({
    queryKey: ["blocks-lookup", propertyId],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("blocks")
        .select("id, name")
        .eq("property_id", propertyId ?? "")
        .is("deleted_at", null)
        .order("name");
      if (error) throw new Error("We couldn't load the blocks.");
      return data ?? [];
    },
  });
}

/**
 * /admin/staff — the Wardens and Accountants who can sign in to the active property: KPIs, a
 * searchable / filterable / sortable table (a property's staff is a short list, so it is filtered
 * in the browser), and one Add / Edit form whose fields are the table's columns. Access is taken
 * away with Revoke (audited, reversible by inviting again); Delete only removes a revoked or never
 * accepted assignment, and is audited too. Every action goes through the admin-staff server
 * functions, which re-check that the caller is the Hostel Admin.
 */
function AdminStaffPage() {
  const { data: role } = useResolvedRole();
  const tenantId = role?.tenantId ?? null;
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  const qc = useQueryClient();
  const listFn = useServerFn(listStaff);
  const inviteFn = useServerFn(inviteStaff);
  const revokeFn = useServerFn(revokeStaff);
  const updateFn = useServerFn(updateStaff);
  const deleteFn = useServerFn(deleteStaff);
  const resendFn = useServerFn(resendStaffInvite);

  const staffQ = useQuery({
    queryKey: ["staff", tenantId, propertyId],
    queryFn: () => listFn({ data: { tenant_id: tenantId ?? "", property_id: propertyId } }),
    enabled: !!tenantId,
  });
  const staff = useMemo(
    () => ((staffQ.data ?? []) as StaffRow[]).filter((s) => isStaffRole(s.role)),
    [staffQ.data],
  );
  const blocksQ = useBlocks(propertyId);
  const blocks = useMemo(() => blocksQ.data ?? [], [blocksQ.data]);
  const blockName = useMemo(() => new Map(blocks.map((b) => [b.id, b.name])), [blocks]);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "name", dir: "asc" });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; row: StaffRow | null }>({
    open: false,
    row: null,
  });
  const [serverContactError, setServerContactError] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<StaffRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<StaffRow | null>(null);

  const activeContacts: ActiveContacts = useMemo(() => {
    const phones = new Set<string>();
    const emails = new Set<string>();
    for (const s of staff) {
      if (s.revoked_at) continue;
      if (s.profile?.phone) phones.add(s.profile.phone.trim());
      if (s.profile?.email) emails.add(s.profile.email.trim().toLowerCase());
    }
    return { phones, emails };
  }, [staff]);

  const counts = useMemo(() => {
    const c = { total: staff.length, ACTIVE: 0, INVITED: 0, REVOKED: 0 };
    for (const s of staff) c[staffStatus(s)] += 1;
    return c;
  }, [staff]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = staff.filter((s) => {
      if (roleFilter !== "ALL" && s.role !== roleFilter) return false;
      if (statusFilter !== "ALL" && staffStatus(s) !== statusFilter) return false;
      if (!needle) return true;
      return [s.profile?.full_name, s.profile?.email, s.profile?.phone].some((f) =>
        (f ?? "").toLowerCase().includes(needle),
      );
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const byName = (a.profile?.full_name ?? "").localeCompare(b.profile?.full_name ?? "");
      if (sort.key === "status") {
        const diff = STATUS_ORDER[staffStatus(a)] - STATUS_ORDER[staffStatus(b)];
        return diff !== 0 ? diff * dir : byName;
      }
      return byName * dir;
    });
  }, [staff, search, roleFilter, statusFilter, sort]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["staff", tenantId] });
  const closeForm = () => setForm((f) => ({ ...f, open: false }));

  const invite = useMutation({
    mutationFn: (v: StaffFormValues) =>
      inviteFn({
        data: {
          tenant_id: tenantId ?? "",
          property_id: propertyId,
          block_id: v.role === "WARDEN" && v.blockId !== "ALL" ? v.blockId : null,
          full_name: v.name.trim() || null,
          phone: v.phone.trim() || null,
          email: v.email.trim() || null,
          role: v.role,
          permissions: v.customize ? v.permissions : undefined,
        },
      }),
    onSuccess: (out, v) => {
      refresh();
      if (!out.email_sent) {
        // The staff record exists but the email didn't go out. The form stays open, so
        // submitting again resends the invitation (the server treats it as a resend).
        toast.error(
          `Staff added, but the invitation email could not be sent: ${out.email_error}. Submit again or use Resend invite.`,
        );
        return;
      }
      toast.success(
        out.resent
          ? "Invitation was already pending — sent it again."
          : v.phone.trim()
            ? "Invitation sent — they get access once they sign in with this phone number."
            : "Invitation sent — they get access once they set up sign-in from the email.",
      );
      closeForm();
    },
    onError: (e) => {
      const message = getErrorMessage(e, "Could not add them");
      if (DUPLICATE_MESSAGES.includes(message)) setServerContactError(message);
      toast.error(message);
    },
  });

  const update = useMutation({
    mutationFn: ({ row, v }: { row: StaffRow; v: StaffFormValues }) =>
      updateFn({
        data: {
          tenant_id: tenantId ?? "",
          role_assignment_id: row.id,
          full_name: v.name.trim(),
          phone: v.phone.trim() || null,
          block_id: row.role === "WARDEN" ? (v.blockId !== "ALL" ? v.blockId : null) : undefined,
          // Off = back to the role defaults ({}); on = only what really differs is stored.
          permissions: !v.customize
            ? {}
            : row.role === "WARDEN"
              ? buildWardenPermissionsPayload(
                  row.permissions,
                  Object.fromEntries(
                    Object.entries(v.permissions).filter(
                      (e): e is [string, boolean] => typeof e[1] === "boolean",
                    ),
                  ),
                )
              : v.permissions,
        },
      }),
    onSuccess: () => {
      toast.success("Staff details saved");
      closeForm();
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not save the changes")),
  });

  const resend = useMutation({
    mutationFn: (id: string) =>
      resendFn({ data: { tenant_id: tenantId ?? "", role_assignment_id: id } }),
    onSuccess: (out) => {
      if (out.ok) toast.success("Invitation resent");
      else toast.error(out.message || "Could not resend the invitation");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not resend the invitation")),
  });

  const revoke = useMutation({
    mutationFn: (id: string) =>
      revokeFn({ data: { tenant_id: tenantId ?? "", role_assignment_id: id } }),
    onSuccess: () => {
      toast.success(pendingRevoke?.is_active ? "Access revoked" : "Invitation cancelled");
      setPendingRevoke(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not revoke access")),
  });

  const del = useMutation({
    mutationFn: (id: string) =>
      deleteFn({ data: { tenant_id: tenantId ?? "", role_assignment_id: id } }),
    onSuccess: () => {
      toast.success("Removed from the staff list");
      setPendingDelete(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not remove them")),
  });

  const kpi = {
    isLoading: staffQ.isLoading || !tenantId,
    isError: staffQ.isError,
    onRetry: () => staffQ.refetch(),
  };
  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir,
    onSort: (key: SortKey, dir: SortDir) => setSort({ key, dir }),
  };
  const hasFilter = !!search.trim() || roleFilter !== "ALL" || statusFilter !== "ALL";

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={Users}
        title="Staff"
        description="Invite Wardens and Accountants and control what they can do"
        actions={
          <Button
            className="h-10 gap-2 rounded-xl px-4 font-semibold"
            disabled={!tenantId}
            onClick={() => {
              setServerContactError(null);
              setForm({ open: true, row: null });
            }}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" /> Add staff
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <FinanceKpiTile
          {...kpi}
          icon={Users}
          label="Total staff"
          value={counts.total.toLocaleString("en-IN")}
          caption="Wardens and Accountants"
        />
        <FinanceKpiTile
          {...kpi}
          icon={CircleCheck}
          label="Active"
          value={counts.ACTIVE.toLocaleString("en-IN")}
          caption="Signed in and has access"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Clock}
          label="Invited"
          value={counts.INVITED.toLocaleString("en-IN")}
          caption="Invitation not accepted yet"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Ban}
          label="Revoked"
          value={counts.REVOKED.toLocaleString("en-IN")}
          caption="Access taken away"
        />
      </div>

      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 lg:flex-row lg:items-center lg:justify-between">
          <ModuleCardTitle
            icon={Users}
            title="Team"
            count={staffQ.data ? rows.length : null}
            description="Expand a row to see exactly what that person can access"
          />
          <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto">
            <div className="relative sm:min-w-0 sm:flex-1 lg:w-64 lg:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email or phone…"
                aria-label="Search staff by name, email or phone"
                className="h-10 rounded-xl pl-9"
              />
            </div>
            <Select value={roleFilter} onValueChange={setRoleFilter}>
              <SelectTrigger className="h-10 rounded-xl sm:w-36" aria-label="Filter by role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All roles</SelectItem>
                <SelectItem value="WARDEN">Wardens</SelectItem>
                <SelectItem value="ACCOUNTANT">Accountants</SelectItem>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-10 rounded-xl sm:w-36" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                <SelectItem value="ACTIVE">Active</SelectItem>
                <SelectItem value="INVITED">Invited</SelectItem>
                <SelectItem value="REVOKED">Revoked</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {!tenantId || staffQ.isLoading ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading staff">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : staffQ.isError ? (
            <div className="py-10 text-center" role="alert">
              <p className="text-sm text-muted-foreground">
                {getErrorMessage(staffQ.error, "We couldn't load your staff. Please try again.")}
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => staffQ.refetch()}>
                Try again
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <Users className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">
                {hasFilter ? "No staff match" : "No staff yet"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasFilter
                  ? "Try another search, role or status."
                  : "Invite your first Warden or Accountant."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <SortableHead label="Name" sortKey="name" {...sortProps} />
                    <TableHead>Email</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Block access</TableHead>
                    <TableHead>Permissions</TableHead>
                    <SortableHead label="Status" sortKey="status" {...sortProps} />
                    <TableHead className="w-[1%] text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((s) => {
                    const status = staffStatus(s);
                    const name = s.profile?.full_name?.trim() || "—";
                    const perms = permissionSummary(s);
                    const isOpen = expandedId === s.id;
                    const block =
                      s.role !== "WARDEN"
                        ? "—"
                        : s.block_id
                          ? (blockName.get(s.block_id) ?? "One block")
                          : "All blocks";
                    return (
                      <Fragment key={s.id}>
                        <TableRow className={cn(isOpen && "bg-muted/30")}>
                          <TableCell>
                            <span className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={cn(
                                  "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
                                  avatarTone(s.id),
                                )}
                                aria-hidden="true"
                              >
                                {name === "—" ? "?" : initials(name)}
                              </span>
                              <span className="max-w-[180px] truncate font-medium text-foreground">
                                {name}
                              </span>
                            </span>
                          </TableCell>
                          <TableCell className="max-w-[220px] truncate text-muted-foreground">
                            {s.profile?.email ?? "—"}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {s.profile?.phone ? displayIndianPhone(s.profile.phone) : "—"}
                          </TableCell>
                          <TableCell>
                            <StaffRolePill role={s.role} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm text-foreground">
                            {block}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            <span
                              className={cn(
                                perms.customised ? "text-primary" : "text-muted-foreground",
                              )}
                            >
                              {perms.label}
                            </span>
                          </TableCell>
                          <TableCell>
                            <StaffStatusPill row={s} />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-1.5">
                              {status === "INVITED" ? (
                                <IconAction
                                  label="Resend invitation"
                                  disabled={resend.isPending && resend.variables === s.id}
                                  onClick={() => resend.mutate(s.id)}
                                >
                                  {resend.isPending && resend.variables === s.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Mail className="h-4 w-4" />
                                  )}
                                </IconAction>
                              ) : null}
                              {status === "ACTIVE" ? (
                                <IconAction
                                  label="Edit"
                                  onClick={() => {
                                    setServerContactError(null);
                                    setForm({ open: true, row: s });
                                  }}
                                >
                                  <Pencil className="h-4 w-4" />
                                </IconAction>
                              ) : null}
                              {status !== "REVOKED" ? (
                                <IconAction
                                  label={
                                    status === "ACTIVE" ? "Revoke access" : "Cancel invitation"
                                  }
                                  isDestructive
                                  onClick={() => setPendingRevoke(s)}
                                >
                                  <UserX className="h-4 w-4" />
                                </IconAction>
                              ) : null}
                              {status !== "ACTIVE" ? (
                                <IconAction
                                  label="Delete"
                                  isDestructive
                                  onClick={() => setPendingDelete(s)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </IconAction>
                              ) : null}
                              <IconAction
                                label={isOpen ? "Hide feature access" : "Show feature access"}
                                pressed={isOpen}
                                onClick={() => setExpandedId(isOpen ? null : s.id)}
                              >
                                {isOpen ? (
                                  <ChevronUp className="h-4 w-4" />
                                ) : (
                                  <ChevronDown className="h-4 w-4" />
                                )}
                              </IconAction>
                            </div>
                          </TableCell>
                        </TableRow>
                        {isOpen ? (
                          <TableRow className="bg-muted/20 hover:bg-muted/20">
                            <TableCell colSpan={8} className="px-4 py-4">
                              <FeatureAccessPanel row={s} />
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <StaffFormDialog
        open={form.open}
        onOpenChange={(open) => (open ? null : closeForm())}
        row={form.row}
        blocks={blocks}
        activeContacts={activeContacts}
        serverContactError={serverContactError}
        isSaving={invite.isPending || update.isPending}
        onSubmit={(v) => {
          setServerContactError(null);
          if (form.row) update.mutate({ row: form.row, v });
          else invite.mutate(v);
        }}
      />

      <AlertDialog
        open={!!pendingRevoke}
        onOpenChange={(open) => !open && !revoke.isPending && setPendingRevoke(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingRevoke && !pendingRevoke.is_active
                ? `Cancel the invitation for ${pendingRevoke.profile?.full_name ?? "this person"}?`
                : `Revoke access for ${pendingRevoke?.profile?.full_name ?? "this person"}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRevoke && !pendingRevoke.is_active
                ? "They can no longer accept it and get access. You can invite them again later."
                : "They lose access to this hostel straight away and their sign-in stops working. Their past activity stays on record, and you can invite them again later."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoke.isPending}>
              {pendingRevoke && !pendingRevoke.is_active ? "Keep invitation" : "Keep access"}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (pendingRevoke) revoke.mutate(pendingRevoke.id);
              }}
              disabled={revoke.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {revoke.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {pendingRevoke && !pendingRevoke.is_active ? "Cancel invitation" : "Revoke access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!pendingDelete}
        onOpenChange={(open) => !open && !del.isPending && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {pendingDelete?.profile?.full_name ?? "this person"} from the list?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.revoked_at
                ? "Their access is already revoked. This removes them from the staff list for good — to work with them again, invite them from scratch."
                : "They never accepted the invitation. This removes it from the staff list for good."}{" "}
              The removal is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={del.isPending}>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (pendingDelete) del.mutate(pendingDelete.id);
              }}
              disabled={del.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {del.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function IconAction({
  label,
  onClick,
  disabled,
  isDestructive,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  isDestructive?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={cn(
        "h-8 w-8 rounded-lg",
        isDestructive &&
          "border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive",
        pressed && "border-primary/40 bg-primary/10 text-primary",
      )}
    >
      {children}
    </Button>
  );
}
