import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";
import { formatProfileDateTime } from "@/components/student/profile/format";
import { supabase } from "@/integrations/supabase/client";
import { useAvatarUrl } from "@/lib/avatar";
import { useLinkedChildren, type ParentChild } from "@/lib/parent";
import { useResolvedRole } from "@/lib/user-role";
import { displayIndianPhone } from "@/schemas/auth";
import { guardianSelfEditSchema } from "@/schemas/guardian";
import { useParentPasswordChange } from "./use-parent-password-change";

/**
 * All data, validation and writes for the parent's own Profile screen —
 * moved out of the former 1,089-line route so the UI is presentation only
 * (same split as the student profile's `useStudentProfile`). Every query key,
 * write and validation rule is unchanged:
 *
 * - ["own-guardian", userId]            guardians row (profile_id = auth user)
 * - ["own-profile"]                     profiles row (avatar_path lives there)
 * - ["own-guardian-relations", gId]     student_guardians links (unlinked_at null)
 * - ["parent-auth-user", userId]        auth user (verified email, last sign-in)
 * - photo: upload to `avatars/{userId}/{ts}-{name}` + profiles.avatar_path, persisted immediately
 * - save:  guardianSelfEditSchema -> guardians.update(full_name, email, occupation, address)
 * - password: useParentPasswordChange (changePasswordSchema -> re-sign-in -> auth.updateUser)
 *
 * Added (read-only): ["parent-children", userId] (the same RLS-gated list
 * every parent screen uses) to show each child's photo and what this
 * guardian is allowed to see.
 */

export const NEEDS_FIX = "Please fix the highlighted fields";

type GuardianAddress = { line1?: string; city?: string; state?: string; pincode?: string } | null;

export interface GuardianRelation {
  relationship: string | null;
  is_emergency_contact: boolean;
  is_primary: boolean;
  student_id: string;
  students: {
    id: string;
    full_name: string;
    admission_number: string;
    status: string;
    property_id: string;
    joined_at: string | null;
  } | null;
}

export type GuardianEditField =
  "fullName" | "email" | "occupation" | "addrLine1" | "addrCity" | "addrState" | "addrPincode";

function readAddress(value: unknown): GuardianAddress {
  return (value ?? null) as GuardianAddress;
}

function issuesToErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    fieldErrors[String(issue.path[0])] = issue.message;
  }
  return fieldErrors;
}

export function useParentProfile() {
  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  // The role query failed, or finished without a signed-in user: show the
  // error notice (with retry) instead of an endless skeleton.
  const isRoleFailed = roleQ.isError || (roleQ.isSuccess && !userId);
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Photo state (persists immediately to `profiles`) ──
  const [uploading, setUploading] = useState(false);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const displayAvatarUrl = useAvatarUrl(avatarPath);
  const [photoViewOpen, setPhotoViewOpen] = useState(false);

  // ── Edit state ──
  const [isEditOpen, setEditOpen] = useState(false);
  const [fields, setFields] = useState<Record<GuardianEditField, string>>({
    fullName: "",
    email: "",
    occupation: "",
    addrLine1: "",
    addrCity: "",
    addrState: "",
    addrPincode: "",
  });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // ── Password state ──
  const [isPasswordOpen, setPasswordOpen] = useState(false);
  const passwordChange = useParentPasswordChange({ onSuccess: () => setPasswordOpen(false) });

  // ─── Queries ────────────────────────────────────────────────────────────

  const guardianQ = useQuery({
    queryKey: ["own-guardian", userId],
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("guardians")
        .select("*")
        .eq("profile_id", userId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  // Same query the Topbar uses for every role's avatar — `guardians` has no
  // avatar_path column, so the photo lives on `profiles` instead.
  const ownProfileQ = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
    enabled: !!userId,
  });

  const guardianId = guardianQ.data?.id ?? null;
  const relationsQ = useQuery({
    queryKey: ["own-guardian-relations", guardianId ?? undefined],
    enabled: !!guardianId,
    queryFn: async () => {
      if (!guardianId) return [];
      const { data, error } = await supabase
        .from("student_guardians")
        .select(
          "relationship, is_emergency_contact, is_primary, student_id, students(id, full_name, admission_number, status, property_id, joined_at)",
        )
        .eq("guardian_id", guardianId)
        .is("unlinked_at", null);
      if (error) throw error;
      return (data ?? []) as unknown as GuardianRelation[];
    },
  });

  const authUserQ = useQuery({
    queryKey: ["parent-auth-user", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      return data.user;
    },
  });

  const childrenQ = useLinkedChildren(userId);

  // ─── Sync from fetched data ─────────────────────────────────────────────

  useEffect(() => {
    setAvatarPath(ownProfileQ.data?.avatar_path ?? null);
  }, [ownProfileQ.data]);

  function fieldsFromGuardian(): Record<GuardianEditField, string> | null {
    const g = guardianQ.data;
    if (!g) return null;
    const addr = readAddress(g.address);
    return {
      fullName: g.full_name ?? "",
      email: g.email ?? "",
      occupation: g.occupation ?? "",
      addrLine1: addr?.line1 ?? "",
      addrCity: addr?.city ?? "",
      addrState: addr?.state ?? "",
      addrPincode: addr?.pincode ?? "",
    };
  }

  // Refill the draft whenever the record changes — but never under an open
  // edit sheet (a background refetch must not wipe what is being typed).
  const isEditOpenRef = useRef(isEditOpen);
  isEditOpenRef.current = isEditOpen;
  useEffect(() => {
    if (isEditOpenRef.current) return;
    const next = fieldsFromGuardian();
    if (next) setFields(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardianQ.data]);

  // ─── Photo upload / remove ──────────────────────────────────────────────

  async function handleAvatarUpload(file: File) {
    if (!userId) return;
    setUploading(true);
    try {
      const path = `${userId}/${Date.now()}-${file.name}`;
      const { error: uploadErr } = await supabase.storage.from("avatars").upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadErr) throw uploadErr;
      const { error: updateErr } = await supabase
        .from("profiles")
        .update({ avatar_path: path })
        .eq("id", userId);
      if (updateErr) throw updateErr;
      setAvatarPath(path);
      toast.success("Photo uploaded");
      qc.invalidateQueries({ queryKey: ["own-profile"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not upload photo");
    } finally {
      setUploading(false);
    }
  }

  const removePhoto = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Not signed in");
      const { error } = await supabase
        .from("profiles")
        .update({ avatar_path: null })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      setAvatarPath(null);
      toast.success("Photo removed");
      qc.invalidateQueries({ queryKey: ["own-profile"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove photo"),
  });

  // ─── Save profile ───────────────────────────────────────────────────────

  const save = useMutation({
    mutationFn: async () => {
      const gId = guardianQ.data?.id;
      if (!gId) throw new Error("Missing guardian record");

      const parsed = guardianSelfEditSchema.safeParse({
        fullName: fields.fullName,
        email: fields.email,
        occupation: fields.occupation,
        address: {
          line1: fields.addrLine1,
          city: fields.addrCity,
          state: fields.addrState,
          pincode: fields.addrPincode,
        },
      });

      if (!parsed.success) {
        setEditErrors(issuesToErrors(parsed.error.issues));
        throw new Error(NEEDS_FIX);
      }
      setEditErrors({});
      const d = parsed.data;

      const hasAddress = d.address && Object.values(d.address).some((v) => v);

      const { error } = await supabase
        .from("guardians")
        .update({
          full_name: d.fullName,
          email: d.email || null,
          occupation: d.occupation || null,
          address: hasAddress ? d.address : null,
        })
        .eq("id", gId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profile updated successfully");
      qc.invalidateQueries({ queryKey: ["own-guardian", userId] });
      setEditOpen(false);
    },
    onError: (e) => {
      if (e instanceof Error && e.message !== NEEDS_FIX) {
        toast.error(e.message);
      }
    },
  });

  // Element that opened the edit sheet, so focus can go back to it on close.
  const editOpenerRef = useRef<HTMLElement | null>(null);

  function beginEdit() {
    editOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const next = fieldsFromGuardian();
    if (next) setFields(next);
    setEditErrors({});
    setEditOpen(true);
  }

  function cancelEdit() {
    const next = fieldsFromGuardian();
    if (next) setFields(next);
    setEditErrors({});
    setEditOpen(false);
  }

  // ─── Derived ────────────────────────────────────────────────────────────

  const g = guardianQ.data ?? null;
  const relations = relationsQ.data ?? [];
  const primaryRelation = relations.find((r) => r.is_primary) ?? relations[0];
  const authUser = authUserQ.data;
  const linkedById = new Map<string, ParentChild>(
    (childrenQ.data ?? []).map((c) => [c.student_id, c]),
  );

  const addr = readAddress(g?.address);
  const addressDisplay = addr
    ? [addr.line1, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ") || null
    : null;

  const isActive = !!g && g.portal_access_enabled && g.status !== "INACTIVE";

  const status: "loading" | "error" | "missing" | "ready" = isRoleFailed
    ? "error"
    : !userId || guardianQ.isLoading
      ? "loading"
      : guardianQ.isError
        ? "error"
        : !g
          ? "missing"
          : "ready";

  return {
    status,
    retry: () => void (isRoleFailed ? roleQ.refetch() : guardianQ.refetch()),
    userId,
    guardian: g,
    identity: {
      fullName: g?.full_name ?? "",
      initial: (g?.full_name ?? "").trim()[0]?.toUpperCase() ?? "P",
      phone: g?.phone ? displayIndianPhone(g.phone) : null,
      occupation: g?.occupation ?? null,
      isActive,
      /** Raw guardians.status for the non-active case (shown humanised by the UI). */
      rawStatus: g?.status ?? null,
      relationship: primaryRelation?.relationship ?? null,
      primaryStudentName: primaryRelation?.students?.full_name ?? null,
    },
    contact: { email: g?.email ?? null, address: addressDisplay },
    account: {
      authEmail: authUser?.email || null,
      isEmailVerified: !!authUser?.email_confirmed_at,
      lastLogin: formatProfileDateTime(authUser?.last_sign_in_at),
      isLoading: authUserQ.isLoading,
      isError: authUserQ.isError,
      retry: () => void authUserQ.refetch(),
    },
    photo: {
      fileInputRef,
      displayUrl: displayAvatarUrl,
      isUploading: uploading,
      isRemoving: removePhoto.isPending,
      onFileSelected: (file: File) => void handleAvatarUpload(file),
      startChange: () => fileInputRef.current?.click(),
      remove: () => removePhoto.mutate(),
      isViewOpen: photoViewOpen,
      setViewOpen: setPhotoViewOpen,
    },
    edit: {
      isOpen: isEditOpen,
      begin: beginEdit,
      cancel: cancelEdit,
      save: () => save.mutate(),
      isSaving: save.isPending,
      fields,
      setField: (name: GuardianEditField, value: string) =>
        setFields((prev) => ({ ...prev, [name]: value })),
      errors: editErrors,
      /** Returns true when focus was moved back to the control that opened the sheet. */
      returnFocus: (): boolean => {
        const el = editOpenerRef.current;
        if (!el || !el.isConnected) return false;
        el.focus();
        return true;
      },
    },
    password: {
      ...passwordChange,
      isFormOpen: isPasswordOpen,
      setFormOpen: setPasswordOpen,
      cancel: () => {
        passwordChange.reset();
        setPasswordOpen(false);
      },
    },
    children: {
      relations,
      linkedById,
      isLoading: relationsQ.isLoading,
      isError: relationsQ.isError,
      retry: () => void relationsQ.refetch(),
    },
  };
}

export type ParentProfileModel = ReturnType<typeof useParentProfile>;
