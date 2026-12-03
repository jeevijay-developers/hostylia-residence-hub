import { useEffect, useRef, useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  formatProfileAddress,
  formatProfileDate,
  formatProfileDateTime,
  genderLabel,
  parseProfileAddress,
  type ProfileAddress,
} from "@/components/student/profile/format";
import { supabase } from "@/integrations/supabase/client";
import { useAvatarUrl } from "@/lib/avatar";
import { useResolvedRole } from "@/lib/user-role";
import { changePasswordSchema } from "@/schemas/auth";
import { wardenProfileEditSchema } from "@/schemas/profile";
import {
  WARDEN_PROFILE_FIELD_META,
  WARDEN_PROFILE_FIELD_NAMES,
  WARDEN_PROFILE_SECTION_FIELDS,
  type WardenProfileEditSection,
  type WardenProfileEditTarget,
  type WardenProfileFieldName,
} from "./fields";

/** Thrown (and swallowed by onError on the sections screen) when field errors are shown inline. */
const FIX_FIELDS_MESSAGE = "Please fix the highlighted fields";

// ─── Data loaders (same selects / filters / query keys as the old pages) ─────

async function fetchWardenProfile(userId: string) {
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) throw error;
  return data;
}

export interface WardenAssignment {
  id: string;
  employee_id: string | null;
  property_id: string | null;
  block_id: string | null;
  granted_at: string;
  is_active: boolean;
  property_name: string | null;
  block_name: string | null;
}

async function fetchWardenAssignments(userId: string): Promise<WardenAssignment[]> {
  const { data: assignments, error } = await supabase
    .from("role_assignments")
    .select("id, employee_id, property_id, block_id, granted_at, is_active, properties(name)")
    .eq("user_id", userId)
    .eq("role", "WARDEN")
    .eq("is_active", true)
    .order("granted_at", { ascending: false });
  if (error) throw error;

  const blockIds = Array.from(
    new Set((assignments ?? []).map((a) => a.block_id).filter((v): v is string => !!v)),
  );
  const blockNames = new Map<string, string>();
  if (blockIds.length > 0) {
    // Same as before: a failed block-name lookup just leaves names blank.
    const { data: blocks } = await supabase.from("blocks").select("id, name").in("id", blockIds);
    for (const b of blocks ?? []) blockNames.set(b.id, b.name);
  }

  return (assignments ?? []).map((a) => ({
    id: a.id,
    employee_id: a.employee_id,
    property_id: a.property_id,
    block_id: a.block_id,
    granted_at: a.granted_at,
    is_active: a.is_active,
    property_name: (a.properties as { name: string } | null)?.name ?? null,
    block_name: a.block_id ? (blockNames.get(a.block_id) ?? null) : null,
  }));
}

export type WardenProfileRow = Awaited<ReturnType<typeof fetchWardenProfile>>;

// ─── Draft (edit form) ───────────────────────────────────────────────────────

/** Every editable value as strings (the form's working copy) + the draft photo path. */
export type WardenProfileDraft = Record<WardenProfileFieldName, string> & {
  avatarPath: string | null;
};

function draftFromProfile(p: WardenProfileRow): WardenProfileDraft {
  const addr = parseProfileAddress(p.address);
  return {
    fullName: p.full_name ?? "",
    phone: p.phone ?? "",
    email: p.email ?? "",
    emergencyContactName: p.emergency_contact_name ?? "",
    emergencyContactNumber: p.emergency_contact_number ?? "",
    alternatePhone: p.alternate_phone ?? "",
    dateOfBirth: p.date_of_birth ?? "",
    gender: p.gender ?? "",
    bloodGroup: p.blood_group ?? "",
    addrLine1: addr?.line1 ?? "",
    addrCity: addr?.city ?? "",
    addrState: addr?.state ?? "",
    addrPincode: addr?.pincode ?? "",
    avatarPath: p.avatar_path,
  };
}

const EMPTY_DRAFT: WardenProfileDraft = {
  fullName: "",
  phone: "",
  email: "",
  emergencyContactName: "",
  emergencyContactNumber: "",
  alternatePhone: "",
  dateOfBirth: "",
  gender: "",
  bloodGroup: "",
  addrLine1: "",
  addrCity: "",
  addrState: "",
  addrPincode: "",
  avatarPath: null,
};

// ─── Model ────────────────────────────────────────────────────────────────────

/** Controlled binding for one form field (value + error + change handler). */
export interface WardenProfileFieldBinding {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

export interface WardenProfileModel {
  profile: WardenProfileRow;

  identity: {
    fullName: string;
    /** First letter of the (draft while editing) name — avatar fallback. */
    initial: string;
    /**
     * Primary assignment's is_active (true while loading, as before); null
     * when the assignment lookup failed with nothing cached — status unknown.
     */
    isActive: boolean | null;
  };

  /** Active WARDEN role_assignments (newest first) summarised for display. */
  assignment: {
    list: WardenAssignment[];
    /** Unique property names joined, or null when none. */
    propertyLabel: string | null;
    /**
     * Unique block names joined, "All Blocks" when assigned without a block
     * scope, or null when there is no assignment to describe (none, or the
     * lookup failed).
     */
    blocksLabel: string | null;
    employeeId: string | null;
    /** Newest assignment's granted_at (en-IN date). */
    assignedSince: string | undefined;
    isLoading: boolean;
    isError: boolean;
    /** The lookup failed and nothing is cached: values are unknown, not empty. */
    isUnavailable: boolean;
    retry: () => void;
  };

  /** Saved values formatted for display (undefined/null = not provided). */
  personal: {
    fullName: string | null;
    dateOfBirth: string | undefined;
    gender: string | undefined;
    phone: string | null;
    alternatePhone: string | null;
    email: string | null;
    bloodGroup: string | null;
  };
  emergency: { name: string | null; number: string | null };
  address: { parts: ProfileAddress | null; display: string | null };

  account: {
    /** profiles.email (what the old "Account & Security" email row showed). */
    email: string | null;
    /** auth.users email — the sign-in identity "Verified" describes. */
    authEmail: string | null;
    isEmailVerified: boolean;
    lastLogin: string | null;
    isLoading: boolean;
    isError: boolean;
    retry: () => void;
  };

  photo: {
    /** Signed URL of the draft photo while editing, else the saved one. */
    displayUrl: string | undefined;
    /** Hidden <input type=file> ref — render it once and pass `onFileSelected`. */
    fileInputRef: RefObject<HTMLInputElement | null>;
    onFileSelected: (file: File) => void;
    isUploading: boolean;
    isRemoving: boolean;
    /** A photo-only edit is open (Save / Cancel bar must be offered). */
    isEditingPhoto: boolean;
    /** Draft photo differs from the saved one. */
    hasPendingChange: boolean;
    /** Enter photo-only edit (unless already editing) and open the file picker. */
    startChange: () => void;
    /** Persists immediately (profiles.avatar_path = null). */
    remove: () => void;
    isViewOpen: boolean;
    setViewOpen: (open: boolean) => void;
  };

  edit: {
    target: WardenProfileEditTarget | null;
    /** Nothing else is being edited. */
    canBegin: boolean;
    begin: (target: WardenProfileEditTarget) => void;
    /** Focus the element that was focused when `begin` ran (the section's Edit button). */
    returnFocus: () => void;
    /** Discard the draft (reset to saved values) and leave edit mode. */
    cancel: () => void;
    /** Validate (wardenProfileEditSchema) + write every field (same payload as before). */
    save: () => void;
    isSaving: boolean;
    draft: WardenProfileDraft;
    /** Error messages keyed by schema path[0] ("fullName", "address", …). */
    errors: Record<string, string>;
    fields: Record<WardenProfileFieldName, WardenProfileFieldBinding>;
    /** A section's own fields plus any other field that currently has an error. */
    visibleFields: (section: WardenProfileEditSection) => WardenProfileFieldName[];
    /** Labels of fields with errors (for the photo-only Save bar). */
    errorFieldLabels: string[];
    /** Sections holding a field with an error (form order). */
    errorSections: WardenProfileEditSection[];
    /**
     * From a photo-only edit: open a section's sheet KEEPING the draft (the
     * uploaded photo and the field errors), so a save blocked by an invalid
     * saved field can be fixed and saved together with the photo.
     */
    continueIn: (section: WardenProfileEditSection) => void;
  };

  password: {
    isFormOpen: boolean;
    setFormOpen: (open: boolean) => void;
    currentPassword: string;
    setCurrentPassword: (v: string) => void;
    newPassword: string;
    setNewPassword: (v: string) => void;
    confirmPassword: string;
    setConfirmPassword: (v: string) => void;
    /** Keys: currentPassword, password, confirmPassword. */
    errors: Record<string, string>;
    canSubmit: boolean;
    submit: () => void;
    isSubmitting: boolean;
    /** Clear the three fields + errors and close the form. */
    cancel: () => void;
  };
}

export type WardenProfileResult =
  | { status: "loading" }
  | { status: "error"; retry: () => void; isRetrying: boolean }
  | { status: "ready"; model: WardenProfileModel };

export interface UseWardenProfileOptions {
  /**
   * "sections" (default) — the /warden/profile screen: view mode with
   * per-section edit sheets. "form" — the /warden/profile/edit full-page
   * form: always editing every field ("all"), skips the assignment and
   * auth-user lookups it never shows, and also toasts "Please fix the
   * highlighted fields" (fields may be scrolled out of view), like that route
   * always did.
   */
  mode?: "sections" | "form";
  /** Runs after a successful save (the edit route navigates back). */
  onSaved?: () => void;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useWardenProfile(options: UseWardenProfileOptions = {}): WardenProfileResult {
  const isFormMode = options.mode === "form";
  const onSavedRef = useRef(options.onSaved);
  onSavedRef.current = options.onSaved;

  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Page state ──
  const [editTarget, setEditTarget] = useState<WardenProfileEditTarget | null>(
    isFormMode ? "all" : null,
  );
  const isEditing = editTarget !== null;
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [photoViewOpen, setPhotoViewOpen] = useState(false);

  // ── Edit form ──
  const [uploading, setUploading] = useState(false);
  const [draft, setDraft] = useState<WardenProfileDraft>(EMPTY_DRAFT);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  // Element focused when an edit began (the section's Edit button); the edit
  // sheet returns focus here when it closes (it has no SheetTrigger).
  const editOpenerRef = useRef<HTMLElement | null>(null);
  // Bumped whenever an edit begins or is cancelled: an avatar upload that
  // finishes after that belongs to an abandoned edit and must not touch the
  // new draft (or the uploading flag of a newer upload).
  const uploadGenRef = useRef(0);

  // ── Password fields ──
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});

  // ─── Data queries (keys unchanged) ────────────────────────────────────────

  const profileQ = useQuery({
    queryKey: ["warden-profile", userId],
    enabled: !!userId,
    queryFn: () => {
      if (!userId) throw new Error("Not signed in");
      return fetchWardenProfile(userId);
    },
  });

  // Called unconditionally (hooks order).
  const displayAvatarUrl = useAvatarUrl(isEditing ? draft.avatarPath : profileQ.data?.avatar_path);

  const assignmentsQ = useQuery({
    queryKey: ["warden-assignments", userId],
    enabled: !!userId && !isFormMode,
    queryFn: () => {
      if (!userId) throw new Error("Not signed in");
      return fetchWardenAssignments(userId);
    },
  });

  const authUserQ = useQuery({
    queryKey: ["warden-auth-user", userId],
    enabled: !!userId && !isFormMode,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      return data.user;
    },
  });

  // ─── Sync edit form from fetched profile ──────────────────────────────────

  useEffect(() => {
    const p = profileQ.data;
    if (!p) return;
    setDraft(draftFromProfile(p));
  }, [profileQ.data]);

  function resetDraftToSaved() {
    const p = profileQ.data;
    if (p) setDraft(draftFromProfile(p));
  }

  // ─── Avatar upload (into the draft; saved with the profile) ───────────────

  async function handleAvatarUpload(file: File) {
    if (!userId) return;
    const gen = uploadGenRef.current;
    const isCurrent = () => uploadGenRef.current === gen;
    setUploading(true);
    try {
      const path = `${userId}/${Date.now()}-${file.name}`;
      const { error } = await supabase.storage.from("avatars").upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (error) throw error;
      // The edit was cancelled (or another began) while uploading: drop it.
      if (!isCurrent()) return;
      setDraft((d) => ({ ...d, avatarPath: path }));
      toast.success("Photo uploaded");
    } catch (e) {
      if (isCurrent()) toast.error(e instanceof Error ? e.message : "Could not upload photo");
    } finally {
      if (isCurrent()) setUploading(false);
    }
  }

  // ─── Remove photo (persists immediately) ─────────────────────────────────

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
      setDraft((d) => ({ ...d, avatarPath: null }));
      toast.success("Photo removed");
      qc.invalidateQueries({ queryKey: ["warden-profile", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove photo"),
  });

  // ─── Save profile (same schema, error keys and payload as before) ─────────

  const save = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Not signed in");
      const parsed = wardenProfileEditSchema.safeParse({
        fullName: draft.fullName,
        phone: draft.phone,
        email: draft.email,
        emergencyContactName: draft.emergencyContactName,
        emergencyContactNumber: draft.emergencyContactNumber,
        alternatePhone: draft.alternatePhone,
        dateOfBirth: draft.dateOfBirth,
        gender: draft.gender || undefined,
        bloodGroup: draft.bloodGroup || undefined,
        address: {
          line1: draft.addrLine1,
          city: draft.addrCity,
          state: draft.addrState,
          pincode: draft.addrPincode,
        },
      });
      if (!parsed.success) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          fieldErrors[String(issue.path[0])] = issue.message;
        }
        setEditErrors(fieldErrors);
        throw new Error(FIX_FIELDS_MESSAGE);
      }
      setEditErrors({});
      const d = parsed.data;
      const hasAddress = d.address && Object.values(d.address).some((v) => v);
      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: d.fullName,
          phone: d.phone,
          email: d.email,
          emergency_contact_name: d.emergencyContactName,
          emergency_contact_number: d.emergencyContactNumber,
          alternate_phone: d.alternatePhone || null,
          date_of_birth: d.dateOfBirth || null,
          gender: d.gender ?? null,
          blood_group: d.bloodGroup ?? null,
          address: hasAddress ? d.address : null,
          avatar_path: draft.avatarPath,
        })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profile updated successfully");
      qc.invalidateQueries({ queryKey: ["warden-profile", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
      if (!isFormMode) setEditTarget(null);
      onSavedRef.current?.();
    },
    onError: (e) => {
      if (!(e instanceof Error)) return;
      if (e.message !== FIX_FIELDS_MESSAGE || isFormMode) toast.error(e.message);
    },
  });

  // ─── Change password (unchanged flow) ─────────────────────────────────────

  const changePassword = useMutation({
    mutationFn: async () => {
      const parsed = changePasswordSchema.safeParse({
        currentPassword,
        password: newPassword,
        confirmPassword,
      });
      if (!parsed.success) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          fieldErrors[String(issue.path[0])] = issue.message;
        }
        setPwErrors(fieldErrors);
        throw new Error(FIX_FIELDS_MESSAGE);
      }
      setPwErrors({});
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData.user?.email) {
        throw new Error("Could not verify your account. Please sign in again.");
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: userData.user.email,
        password: parsed.data.currentPassword,
      });
      if (signInErr) {
        setPwErrors({ currentPassword: "Current password is incorrect" });
        throw new Error("Current password is incorrect");
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });
      if (updateErr) {
        throw updateErr;
      }
    },
    onSuccess: () => {
      toast.success("Password changed successfully");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwErrors({});
      setShowPasswordForm(false);
    },
    onError: (e) => {
      const msg = e instanceof Error ? e.message : "Could not change password";
      if (msg !== FIX_FIELDS_MESSAGE) toast.error(msg);
    },
  });

  function cancelPasswordForm() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPwErrors({});
    setShowPasswordForm(false);
  }

  // ─── Edit mode ────────────────────────────────────────────────────────────

  function rememberOpener() {
    const active = typeof document === "undefined" ? null : document.activeElement;
    editOpenerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }

  /** Abandon any in-flight avatar upload (its result is ignored). */
  function abandonUpload() {
    uploadGenRef.current += 1;
    setUploading(false);
  }

  function beginEdit(target: WardenProfileEditTarget) {
    rememberOpener();
    abandonUpload();
    // Always start from the saved values: the draft only holds edits for the
    // one section (or photo) that is open; saving writes every other field
    // back unchanged.
    resetDraftToSaved();
    setEditErrors({});
    setEditTarget(target);
  }

  function cancelEdit() {
    abandonUpload();
    resetDraftToSaved();
    setEditErrors({});
    setEditTarget(isFormMode ? "all" : null);
  }

  function continueEditIn(section: WardenProfileEditSection) {
    // Only from a finished photo-only edit; the draft (photo + errors) is kept.
    if (editTarget !== "photo" || uploading) return;
    rememberOpener();
    setEditTarget(section);
  }

  // ─── Guards ───────────────────────────────────────────────────────────────

  if (roleQ.isLoading || profileQ.isLoading) return { status: "loading" };
  if (!profileQ.data) {
    return {
      status: "error",
      isRetrying: roleQ.isFetching || profileQ.isFetching,
      retry: () => {
        if (roleQ.isError || !userId) void roleQ.refetch();
        else void profileQ.refetch();
      },
    };
  }

  // ─── Derived values ───────────────────────────────────────────────────────

  const p = profileQ.data;
  const assignments = assignmentsQ.data ?? [];
  const primary = assignments[0];
  const authUser = authUserQ.data;
  const addr = parseProfileAddress(p.address);

  const propertyLabel =
    Array.from(new Set(assignments.map((a) => a.property_name).filter(Boolean))).join(", ") || null;
  // No assignment (or a failed lookup) has no block scope to describe, so it
  // is null ("—"), never "All Blocks".
  const blocksLabel =
    assignments.length === 0
      ? null
      : Array.from(new Set(assignments.map((a) => a.block_name).filter(Boolean))).join(", ") ||
        "All Blocks";
  const isAssignmentUnavailable = assignmentsQ.isError && assignments.length === 0;

  const initial =
    (isEditing ? draft.fullName : (p.full_name ?? "W")).trim()[0]?.toUpperCase() ?? "W";

  function bindField(name: WardenProfileFieldName): WardenProfileFieldBinding {
    const errorKey = WARDEN_PROFILE_FIELD_META[name].errorKey;
    // The schema reports every address problem under one "address" key, so the
    // message is shown once (under the street line), not four times.
    const showsError = errorKey !== "address" || name === "addrLine1";
    return {
      value: draft[name],
      error: showsError ? editErrors[errorKey] : undefined,
      onChange: (v) => {
        setDraft((d) => ({ ...d, [name]: v }));
        // Clear the stale message once the user edits the field (re-checked on save).
        setEditErrors((prev) => {
          if (!(errorKey in prev)) return prev;
          const next = { ...prev };
          delete next[errorKey];
          return next;
        });
      },
    };
  }
  const fields = Object.fromEntries(
    WARDEN_PROFILE_FIELD_NAMES.map((name) => [name, bindField(name)]),
  ) as Record<WardenProfileFieldName, WardenProfileFieldBinding>;

  const errorFieldNames = WARDEN_PROFILE_FIELD_NAMES.filter(
    (name) => editErrors[WARDEN_PROFILE_FIELD_META[name].errorKey] !== undefined,
  );

  const model: WardenProfileModel = {
    profile: p,
    identity: {
      fullName: p.full_name ?? "",
      initial,
      isActive: isAssignmentUnavailable ? null : (primary?.is_active ?? true),
    },
    assignment: {
      list: assignments,
      propertyLabel,
      blocksLabel,
      employeeId: primary?.employee_id ?? null,
      assignedSince: formatProfileDate(primary?.granted_at),
      isLoading: assignmentsQ.isLoading,
      isError: assignmentsQ.isError,
      isUnavailable: isAssignmentUnavailable,
      retry: () => void assignmentsQ.refetch(),
    },
    personal: {
      fullName: p.full_name,
      dateOfBirth: formatProfileDate(p.date_of_birth),
      gender: genderLabel(p.gender),
      phone: p.phone,
      alternatePhone: p.alternate_phone,
      email: p.email,
      bloodGroup: p.blood_group,
    },
    emergency: { name: p.emergency_contact_name, number: p.emergency_contact_number },
    address: { parts: addr, display: formatProfileAddress(addr) },
    account: {
      email: p.email,
      authEmail: authUser?.email ?? null,
      isEmailVerified: !!authUser?.email_confirmed_at,
      lastLogin: formatProfileDateTime(authUser?.last_sign_in_at),
      isLoading: authUserQ.isLoading,
      isError: authUserQ.isError,
      retry: () => void authUserQ.refetch(),
    },
    photo: {
      displayUrl: displayAvatarUrl,
      fileInputRef,
      onFileSelected: (file) => void handleAvatarUpload(file),
      isUploading: uploading,
      isRemoving: removePhoto.isPending,
      isEditingPhoto: editTarget === "photo",
      hasPendingChange: isEditing && draft.avatarPath !== p.avatar_path,
      startChange: () => {
        // Picking again during a photo edit (or on the full form) keeps the draft.
        if (editTarget !== "photo" && editTarget !== "all") beginEdit("photo");
        fileInputRef.current?.click();
      },
      remove: () => removePhoto.mutate(),
      isViewOpen: photoViewOpen,
      setViewOpen: setPhotoViewOpen,
    },
    edit: {
      target: editTarget,
      canBegin: editTarget === null,
      begin: beginEdit,
      returnFocus: () => {
        const el = editOpenerRef.current;
        editOpenerRef.current = null;
        if (el && el.isConnected) el.focus();
      },
      cancel: cancelEdit,
      save: () => save.mutate(),
      isSaving: save.isPending,
      draft,
      errors: editErrors,
      fields,
      visibleFields: (section) => {
        const own = WARDEN_PROFILE_SECTION_FIELDS[section];
        return [...own, ...errorFieldNames.filter((name) => !own.includes(name))];
      },
      errorFieldLabels: errorFieldNames
        .filter(
          (name) => WARDEN_PROFILE_FIELD_META[name].errorKey !== "address" || name === "addrLine1",
        )
        .map((name) => WARDEN_PROFILE_FIELD_META[name].label),
      errorSections: (["personal", "emergency", "address"] as const).filter((section) =>
        errorFieldNames.some((name) => WARDEN_PROFILE_FIELD_META[name].section === section),
      ),
      continueIn: continueEditIn,
    },
    password: {
      isFormOpen: showPasswordForm,
      setFormOpen: setShowPasswordForm,
      currentPassword,
      setCurrentPassword,
      newPassword,
      setNewPassword,
      confirmPassword,
      setConfirmPassword,
      errors: pwErrors,
      canSubmit:
        !changePassword.isPending && !!currentPassword && !!newPassword && !!confirmPassword,
      submit: () => changePassword.mutate(),
      isSubmitting: changePassword.isPending,
      cancel: cancelPasswordForm,
    },
  };

  return { status: "ready", model };
}
