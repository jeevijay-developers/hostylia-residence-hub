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
import { accountantProfileEditSchema } from "@/schemas/profile";
import {
  ACCOUNTANT_PROFILE_EDIT_SECTIONS,
  ACCOUNTANT_PROFILE_FIELD_META,
  ACCOUNTANT_PROFILE_FIELD_NAMES,
  ACCOUNTANT_PROFILE_SECTION_FIELDS,
  type AccountantProfileEditSection,
  type AccountantProfileEditTarget,
  type AccountantProfileFieldName,
} from "./fields";

/** Thrown (and never toasted, as before) when field errors are shown inline. */
const FIX_FIELDS_MESSAGE = "Please fix the highlighted fields";

/** Shown when the active assignment has no property scope (or there is none) — as before. */
const ALL_PROPERTIES_LABEL = "All properties";

// ─── Data loaders (same selects / filters / query keys as the old pages) ─────

/**
 * The old /accountant/profile select. The old /accountant/profile/edit route
 * shared the same query key with a narrower select (id, full_name, phone,
 * email, avatar_path), so whichever page loaded first left the other with the
 * wrong cache shape; both now use this one superset select.
 */
const PROFILE_SELECT =
  "id, full_name, phone, email, avatar_path, alternate_phone, date_of_birth, gender, blood_group, emergency_contact_name, emergency_contact_number, address";

async function fetchAccountantProfile(userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT)
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data;
}

async function fetchAccountantAssignment(userId: string) {
  const { data, error } = await supabase
    .from("role_assignments")
    .select("employee_id, property_id, is_active, properties(name)")
    .eq("user_id", userId)
    .eq("role", "ACCOUNTANT")
    .eq("is_active", true)
    .order("granted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export type AccountantProfileRow = Awaited<ReturnType<typeof fetchAccountantProfile>>;

// ─── Draft (edit form) ───────────────────────────────────────────────────────

/** Every editable value as strings (the form's working copy) + the draft photo path. */
export type AccountantProfileDraft = Record<AccountantProfileFieldName, string> & {
  avatarPath: string | null;
};

function draftFromProfile(p: AccountantProfileRow): AccountantProfileDraft {
  const addr = parseProfileAddress(p.address);
  return {
    fullName: p.full_name ?? "",
    phone: p.phone ?? "",
    alternatePhone: p.alternate_phone ?? "",
    dateOfBirth: p.date_of_birth ?? "",
    gender: p.gender ?? "",
    bloodGroup: p.blood_group ?? "",
    emergencyContactName: p.emergency_contact_name ?? "",
    emergencyContactNumber: p.emergency_contact_number ?? "",
    addrLine1: addr?.line1 ?? "",
    addrCity: addr?.city ?? "",
    addrState: addr?.state ?? "",
    addrPincode: addr?.pincode ?? "",
    avatarPath: p.avatar_path,
  };
}

const EMPTY_DRAFT: AccountantProfileDraft = {
  fullName: "",
  phone: "",
  alternatePhone: "",
  dateOfBirth: "",
  gender: "",
  bloodGroup: "",
  emergencyContactName: "",
  emergencyContactNumber: "",
  addrLine1: "",
  addrCity: "",
  addrState: "",
  addrPincode: "",
  avatarPath: null,
};

/** Zod issues -> { [path[0]]: message } (the old pages' error map, unchanged). */
function issuesToErrors(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    fieldErrors[String(issue.path[0])] = issue.message;
  }
  return fieldErrors;
}

// ─── Model ────────────────────────────────────────────────────────────────────

/** Controlled binding for one form field (value + error + change handler). */
export interface AccountantProfileFieldBinding {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

export interface AccountantProfileModel {
  profile: AccountantProfileRow;

  identity: {
    fullName: string;
    /** First letter of the (draft while editing) name — avatar fallback. */
    initial: string;
    /**
     * Assignment's is_active (true while loading or with no assignment, as
     * before); null when the assignment lookup failed with nothing cached.
     */
    isActive: boolean | null;
  };

  /** The newest active ACCOUNTANT role_assignment, summarised for display. */
  assignment: {
    /** Property name, "All properties" when unscoped/none (as before); null when unavailable. */
    propertyLabel: string | null;
    employeeId: string | null;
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
    /**
     * The header's camera ("Profile photo options") button. Focus returns here
     * when the photo-only Save / Cancel bar (or a sheet reached from it) closes.
     */
    triggerRef: RefObject<HTMLButtonElement | null>;
    onFileSelected: (file: File) => void;
    isUploading: boolean;
    isRemoving: boolean;
    /** A photo-only edit is open (Save / Cancel bar must be offered). */
    isEditingPhoto: boolean;
    /** Draft photo differs from the saved one. */
    hasPendingChange: boolean;
    /** Enter photo-only edit (unless already editing) and open the file picker. */
    startChange: () => void;
    /**
     * Profile screen: persists immediately (profiles.avatar_path = null).
     * Edit form: clears the draft photo only (saved with Save), as before.
     */
    remove: () => void;
    isViewOpen: boolean;
    setViewOpen: (open: boolean) => void;
  };

  edit: {
    target: AccountantProfileEditTarget | null;
    /** Nothing else is being edited. */
    canBegin: boolean;
    begin: (target: AccountantProfileEditTarget) => void;
    /** Focus the element that was focused when `begin` ran (the section's Edit button). */
    returnFocus: () => void;
    /** Discard the draft (reset to saved values) and leave edit mode. */
    cancel: () => void;
    /** Validate (accountantProfileEditSchema) + write (same payload as before). */
    save: () => void;
    isSaving: boolean;
    draft: AccountantProfileDraft;
    /** Error messages keyed by schema path[0] ("fullName", "address", …). */
    errors: Record<string, string>;
    fields: Record<AccountantProfileFieldName, AccountantProfileFieldBinding>;
    /**
     * A section's own fields plus every other field a save in this edit was
     * rejected for. Sticky: a field stays listed while it is being fixed (its
     * message clears on change, the field does not disappear).
     */
    visibleFields: (section: AccountantProfileEditSection) => AccountantProfileFieldName[];
    /** Labels of the fields a save in this edit was rejected for (photo-only Save bar). */
    errorFieldLabels: string[];
    /** Sections holding a field a save in this edit was rejected for (form order). */
    errorSections: AccountantProfileEditSection[];
    /**
     * From a photo-only edit: open a section's sheet KEEPING the draft (the
     * uploaded photo and the field errors), so a save blocked by an invalid
     * saved field can be fixed and saved together with the photo.
     */
    continueIn: (section: AccountantProfileEditSection) => void;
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

export type AccountantProfileResult =
  | { status: "loading" }
  | { status: "error"; retry: () => void; isRetrying: boolean }
  | { status: "ready"; model: AccountantProfileModel };

export interface UseAccountantProfileOptions {
  /**
   * "sections" (default) — the /accountant/profile screen: view mode with
   * per-section edit sheets; save validates + writes every editable field
   * (the old page's payload); Remove photo persists immediately.
   *
   * "form" — the /accountant/profile/edit route, kept exactly as it behaved:
   * always editing ("all"), only Full Name + Phone (+ read-only Email) and
   * the photo; validates `{ fullName, phone }`; writes full_name, phone and
   * avatar_path only; Remove clears the draft photo (saved with Save); toast
   * "Profile updated". Skips the assignment and auth-user lookups it never
   * showed.
   */
  mode?: "sections" | "form";
  /** Runs after a successful save (the edit route navigates back). */
  onSaved?: () => void;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useAccountantProfile(
  options: UseAccountantProfileOptions = {},
): AccountantProfileResult {
  const isFormMode = options.mode === "form";
  const onSavedRef = useRef(options.onSaved);
  onSavedRef.current = options.onSaved;

  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoTriggerRef = useRef<HTMLButtonElement>(null);

  // ── Page state ──
  const [editTarget, setEditTarget] = useState<AccountantProfileEditTarget | null>(
    isFormMode ? "all" : null,
  );
  const isEditing = editTarget !== null;
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [photoViewOpen, setPhotoViewOpen] = useState(false);

  // ── Edit form ──
  const [uploading, setUploading] = useState(false);
  const [draft, setDraft] = useState<AccountantProfileDraft>(EMPTY_DRAFT);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  // Fields a save in the current edit was rejected for. Unlike `editErrors`
  // (cleared per field as the user types) these stay until the edit begins,
  // ends or saves, so "Also needs fixing" fields do not unmount mid-typing.
  const [failedFields, setFailedFields] = useState<AccountantProfileFieldName[]>([]);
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
    queryKey: ["accountant-profile", userId],
    enabled: !!userId,
    queryFn: () => {
      if (!userId) throw new Error("Not signed in");
      return fetchAccountantProfile(userId);
    },
  });

  // Called unconditionally (hooks order).
  const displayAvatarUrl = useAvatarUrl(isEditing ? draft.avatarPath : profileQ.data?.avatar_path);

  const assignmentQ = useQuery({
    queryKey: ["accountant-assignment", userId],
    enabled: !!userId && !isFormMode,
    queryFn: () => {
      if (!userId) throw new Error("Not signed in");
      return fetchAccountantAssignment(userId);
    },
  });

  const authUserQ = useQuery({
    queryKey: ["accountant-auth-user", userId],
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

  /** Show inline errors and remember the failing fields for this edit. */
  function reportFieldErrors(errors: Record<string, string>) {
    setEditErrors(errors);
    const failing = ACCOUNTANT_PROFILE_FIELD_NAMES.filter(
      (name) => errors[ACCOUNTANT_PROFILE_FIELD_META[name].errorKey] !== undefined,
    );
    setFailedFields((prev) => [...prev, ...failing.filter((name) => !prev.includes(name))]);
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

  // ─── Remove photo (profile screen: persists immediately) ─────────────────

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
      qc.invalidateQueries({ queryKey: ["accountant-profile", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove photo"),
  });

  // ─── Save profile (same schema, error keys and payloads as before) ────────

  const save = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Not signed in");

      if (isFormMode) {
        // The old /accountant/profile/edit save, unchanged.
        const parsed = accountantProfileEditSchema.safeParse({
          fullName: draft.fullName,
          phone: draft.phone,
        });
        if (!parsed.success) {
          reportFieldErrors(issuesToErrors(parsed.error.issues));
          throw new Error(FIX_FIELDS_MESSAGE);
        }
        setEditErrors({});
        const { error } = await supabase
          .from("profiles")
          .update({
            full_name: parsed.data.fullName,
            phone: parsed.data.phone,
            avatar_path: draft.avatarPath,
          })
          .eq("id", userId);
        if (error) throw error;
        return;
      }

      // The old /accountant/profile save, unchanged.
      const parsed = accountantProfileEditSchema.safeParse({
        fullName: draft.fullName,
        phone: draft.phone,
        alternatePhone: draft.alternatePhone,
        dateOfBirth: draft.dateOfBirth,
        gender: draft.gender || undefined,
        bloodGroup: draft.bloodGroup || undefined,
        emergencyContactName: draft.emergencyContactName,
        emergencyContactNumber: draft.emergencyContactNumber,
        address: {
          line1: draft.addrLine1,
          city: draft.addrCity,
          state: draft.addrState,
          pincode: draft.addrPincode,
        },
      });
      if (!parsed.success) {
        reportFieldErrors(issuesToErrors(parsed.error.issues));
        throw new Error(FIX_FIELDS_MESSAGE);
      }
      setEditErrors({});
      const d = parsed.data;
      const hasAddress = d.address && Object.values(d.address).some((v) => v);
      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: d.fullName,
          phone: d.phone || null,
          alternate_phone: d.alternatePhone || null,
          date_of_birth: d.dateOfBirth || null,
          gender: d.gender ?? null,
          blood_group: d.bloodGroup ?? null,
          emergency_contact_name: d.emergencyContactName || null,
          emergency_contact_number: d.emergencyContactNumber || null,
          address: hasAddress ? d.address : null,
          avatar_path: draft.avatarPath,
        })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(isFormMode ? "Profile updated" : "Profile updated successfully");
      qc.invalidateQueries({ queryKey: ["accountant-profile", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
      setFailedFields([]);
      if (!isFormMode) setEditTarget(null);
      onSavedRef.current?.();
    },
    onError: (e) => {
      if (e instanceof Error && e.message !== FIX_FIELDS_MESSAGE) toast.error(e.message);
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
        setPwErrors(issuesToErrors(parsed.error.issues));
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

  function beginEdit(target: AccountantProfileEditTarget) {
    rememberOpener();
    abandonUpload();
    // Always start from the saved values: the draft only holds edits for the
    // one section (or photo) that is open; saving writes every other field
    // back unchanged.
    resetDraftToSaved();
    setEditErrors({});
    setFailedFields([]);
    setEditTarget(target);
  }

  function cancelEdit() {
    abandonUpload();
    resetDraftToSaved();
    setEditErrors({});
    setFailedFields([]);
    setEditTarget(isFormMode ? "all" : null);
  }

  function continueEditIn(section: AccountantProfileEditSection) {
    // Only from a finished photo-only edit; the draft (photo + errors) is kept.
    if (editTarget !== "photo" || uploading) return;
    // The "Fix …" button that opened the sheet unmounts with the photo bar, so
    // the sheet returns focus to the camera button instead.
    editOpenerRef.current = photoTriggerRef.current;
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
  const a = assignmentQ.data;
  const authUser = authUserQ.data;
  const addr = parseProfileAddress(p.address);

  // A failed lookup with nothing cached is "unknown", never "All properties".
  const isAssignmentUnavailable = assignmentQ.isError && a === undefined;
  const propertyLabel = isAssignmentUnavailable
    ? null
    : ((a?.properties as { name: string } | null)?.name ?? ALL_PROPERTIES_LABEL);

  const initial =
    (isEditing ? draft.fullName : (p.full_name ?? "")).trim()[0]?.toUpperCase() ?? "A";

  function bindField(name: AccountantProfileFieldName): AccountantProfileFieldBinding {
    const errorKey = ACCOUNTANT_PROFILE_FIELD_META[name].errorKey;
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
    ACCOUNTANT_PROFILE_FIELD_NAMES.map((name) => [name, bindField(name)]),
  ) as Record<AccountantProfileFieldName, AccountantProfileFieldBinding>;

  // Form order, from the sticky list (see `failedFields`).
  const errorFieldNames = ACCOUNTANT_PROFILE_FIELD_NAMES.filter((name) =>
    failedFields.includes(name),
  );

  const model: AccountantProfileModel = {
    profile: p,
    identity: {
      fullName: p.full_name ?? "",
      initial,
      isActive: isAssignmentUnavailable ? null : (a?.is_active ?? true),
    },
    assignment: {
      propertyLabel,
      employeeId: a?.employee_id ?? null,
      isLoading: assignmentQ.isLoading,
      isError: assignmentQ.isError,
      isUnavailable: isAssignmentUnavailable,
      retry: () => void assignmentQ.refetch(),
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
      triggerRef: photoTriggerRef,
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
      remove: () => {
        if (isFormMode) setDraft((d) => ({ ...d, avatarPath: null }));
        else removePhoto.mutate();
      },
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
        // The opener went away with the photo bar: fall back to the camera button.
        else if (el) photoTriggerRef.current?.focus();
      },
      cancel: cancelEdit,
      save: () => save.mutate(),
      isSaving: save.isPending,
      draft,
      errors: editErrors,
      fields,
      visibleFields: (section) => {
        const own = ACCOUNTANT_PROFILE_SECTION_FIELDS[section];
        return [...own, ...errorFieldNames.filter((name) => !own.includes(name))];
      },
      errorFieldLabels: errorFieldNames
        .filter(
          (name) =>
            ACCOUNTANT_PROFILE_FIELD_META[name].errorKey !== "address" || name === "addrLine1",
        )
        .map((name) => ACCOUNTANT_PROFILE_FIELD_META[name].label),
      errorSections: ACCOUNTANT_PROFILE_EDIT_SECTIONS.filter((section) =>
        errorFieldNames.some((name) => ACCOUNTANT_PROFILE_FIELD_META[name].section === section),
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
