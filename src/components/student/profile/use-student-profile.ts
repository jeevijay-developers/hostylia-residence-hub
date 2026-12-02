import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAvatarUrl } from "@/lib/avatar";
import { useStudentPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { changePasswordSchema } from "@/schemas/auth";
import { studentSelfProfileSchema } from "@/schemas/student";
import {
  PROFILE_FIELD_META,
  PROFILE_FIELD_NAMES,
  PROFILE_SECTION_FIELDS,
  type ProfileEditSection,
  type ProfileEditTarget,
  type ProfileFieldName,
} from "./fields";
import {
  formatProfileAddress,
  formatProfileDate,
  formatProfileDateTime,
  genderLabel,
  kycOverallStatus,
  parseProfileAddress,
  studentStatusPresentation,
  type KycOverallStatus,
  type ProfileAddress,
  type ProfileStatusPresentation,
} from "./format";
import {
  digitsOnlyCharError,
  dobFieldError,
  emailFieldError,
  mobileNumberError,
  nameCharError,
  notPurelyNumericError,
  optionalNameError,
  pincodeFieldError,
  placeNameError,
  requiredNameError,
} from "./validators";

const OPEN_ALLOCATION_STATUSES = [
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVE_OUT_INSPECTION",
  "PENDING_AGREEMENT",
  "PENDING_PAYMENT",
];

/** Thrown (and swallowed by onError) when field errors are shown inline. */
const FIX_FIELDS_MESSAGE = "Please fix the highlighted fields";

// ─── Data loaders (same selects/filters as the original page) ────────────────

async function fetchStudentRecord(userId: string) {
  const { data, error } = await supabase
    .from("students")
    .select(
      "id, tenant_id, property_id, admission_number, status, full_name, phone, email, date_of_birth, gender, academic_institute, course_name, academic_year, photo_path, joined_at",
    )
    .eq("profile_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function fetchProfileExtra(userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, blood_group, emergency_contact_name, emergency_contact_number, address, avatar_path, status",
    )
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data;
}

async function fetchStudentDocs(studentId: string) {
  const { data, error } = await supabase
    .from("documents")
    .select("id, document_type, original_filename, verification_status, rejection_reason")
    .eq("owner_type", "STUDENT")
    .eq("owner_id", studentId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

async function fetchPropertyName(propertyId: string) {
  const { data, error } = await supabase
    .from("properties")
    .select("name")
    .eq("id", propertyId)
    .single();
  if (error) throw error;
  return data;
}

async function fetchCurrentAllocation(studentId: string) {
  const { data, error } = await supabase
    .from("allocations")
    .select(
      "id, status, bed:beds(code, room:rooms(room_number), floor:floors(name, floor_number), block:blocks(name))",
    )
    .eq("student_id", studentId)
    .in("status", OPEN_ALLOCATION_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export type StudentRecord = NonNullable<Awaited<ReturnType<typeof fetchStudentRecord>>>;
export type StudentProfileExtra = Awaited<ReturnType<typeof fetchProfileExtra>>;
export type StudentKycDoc = Awaited<ReturnType<typeof fetchStudentDocs>>[number];

// ─── Draft (edit form) ───────────────────────────────────────────────────────

/** Every editable value, as strings (the form's working copy). */
export type ProfileDraft = Record<ProfileFieldName, string> & { avatarPath: string | null };

function draftFromRecords(s: StudentRecord, p: StudentProfileExtra): ProfileDraft {
  const addr = parseProfileAddress(p.address);
  return {
    fullName: s.full_name ?? "",
    phone: s.phone ?? "",
    email: s.email ?? "",
    dateOfBirth: s.date_of_birth ?? "",
    gender: s.gender ?? "",
    academicInstitute: s.academic_institute ?? "",
    courseName: s.course_name ?? "",
    academicYear: s.academic_year ?? "",
    bloodGroup: p.blood_group ?? "",
    emergencyContactName: p.emergency_contact_name ?? "",
    emergencyContactNumber: p.emergency_contact_number ?? "",
    addrLine1: addr?.line1 ?? "",
    addrCity: addr?.city ?? "",
    addrState: addr?.state ?? "",
    addrPincode: addr?.pincode ?? "",
    avatarPath: s.photo_path || p.avatar_path,
  };
}

const EMPTY_DRAFT: ProfileDraft = {
  fullName: "",
  phone: "",
  email: "",
  dateOfBirth: "",
  gender: "",
  academicInstitute: "",
  courseName: "",
  academicYear: "",
  bloodGroup: "",
  emergencyContactName: "",
  emergencyContactNumber: "",
  addrLine1: "",
  addrCity: "",
  addrState: "",
  addrPincode: "",
  avatarPath: null,
};

/**
 * Live (typing) check per field — `null` = no live check (selects, Academic
 * Year and Address line, exactly like the original page). The same function
 * runs on blur, but only once the value differs from the loaded value.
 */
const LIVE_FIELD_CHECK: Record<ProfileFieldName, ((value: string) => string | null) | null> = {
  fullName: (v) => nameCharError(v) ?? requiredNameError(v),
  dateOfBirth: (v) => dobFieldError(v),
  gender: null,
  phone: (v) => digitsOnlyCharError(v) ?? mobileNumberError(v, true),
  email: (v) => emailFieldError(v),
  bloodGroup: null,
  academicInstitute: (v) => notPurelyNumericError(v, "institute name"),
  courseName: (v) => notPurelyNumericError(v, "course name"),
  academicYear: null,
  emergencyContactName: (v) => nameCharError(v) ?? optionalNameError(v),
  emergencyContactNumber: (v) => digitsOnlyCharError(v) ?? mobileNumberError(v, false),
  addrLine1: null,
  addrCity: (v) => nameCharError(v) ?? placeNameError(v),
  addrState: (v) => nameCharError(v) ?? placeNameError(v),
  addrPincode: (v) => digitsOnlyCharError(v) ?? pincodeFieldError(v),
};

// ─── Model ────────────────────────────────────────────────────────────────────

/** Controlled binding for one form field (value + error + handlers). */
export interface ProfileFieldBinding {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
  onBlur: () => void;
}

export interface StudentProfileModel {
  student: StudentRecord;
  profile: StudentProfileExtra;
  /**
   * `can("profile", "edit")` — gates section edits, photo change/remove and KYC
   * upload. Deliberate change: the old page only gated KYC upload with it, so
   * students with the `student_profile_edit = false` override now also lose
   * profile/photo editing (PersonalTab/AcademicTab explain why).
   */
  canEdit: boolean;

  identity: {
    fullName: string;
    admissionNumber: string;
    /** First letter of the (draft while editing) name — avatar fallback. */
    initial: string;
    status: string;
    isActive: boolean;
    statusPresentation: ProfileStatusPresentation;
    joinedOn: string | undefined;
  };

  /** Property + open allocation. Values are null when unknown / not allocated. */
  placement: {
    propertyName: string | null;
    blockName: string | null;
    roomNumber: string | null;
    bedCode: string | null;
    floorName: string | null;
    isAllocated: boolean;
    isLoading: boolean;
    /** Either query failed (allocError || propertyError). */
    isError: boolean;
    /** The open-allocation (block/floor/room/bed) query failed. */
    allocError: boolean;
    /** Only the building-name query failed. */
    propertyError: boolean;
    /** Refetches only the failed queries. */
    retry: () => void;
  };

  /** Saved (server) values formatted for display. undefined/null = not provided. */
  personal: {
    fullName: string;
    dateOfBirth: string | undefined;
    gender: string | undefined;
    phone: string | null;
    email: string | null;
    bloodGroup: string | null;
  };
  academic: {
    institute: string | null;
    course: string | null;
    academicYear: string | null;
  };
  emergency: {
    name: string | null;
    number: string | null;
  };
  address: {
    parts: ProfileAddress | null;
    display: string | null;
  };

  account: {
    /** students.email (what the old "Auth Email" row showed). */
    email: string | null;
    /** auth.users email (sign-in identity). */
    authEmail: string | null;
    isEmailVerified: boolean;
    lastLogin: string | null;
    isLoading: boolean;
    isError: boolean;
    retry: () => void;
    user: User | null | undefined;
  };

  photo: {
    /** Signed URL of the draft photo while editing, else the saved one. */
    displayUrl: string | undefined;
    /** Hidden <input type=file> ref — render it once and pass `onFileSelected`. */
    fileInputRef: RefObject<HTMLInputElement | null>;
    onFileSelected: (file: File) => void;
    isUploading: boolean;
    isRemoving: boolean;
    /** True while a photo-only edit is open (Save/Cancel must be offered). */
    isEditingPhoto: boolean;
    /** Draft photo differs from the saved one. */
    hasPendingChange: boolean;
    /** Enter photo-only edit and open the file picker (no-op when !canEdit). */
    startChange: () => void;
    /** Persists immediately (students.photo_path + profiles.avatar_path = null). */
    remove: () => void;
    isViewOpen: boolean;
    setViewOpen: (open: boolean) => void;
  };

  edit: {
    /** What is open for editing, or null in view mode. */
    target: ProfileEditTarget | null;
    /** canEdit && nothing else is being edited. */
    canBegin: boolean;
    begin: (target: ProfileEditTarget) => void;
    /**
     * Focus the element that was focused when `begin` ran (the section's Edit
     * button). The edit sheets have no SheetTrigger, so Radix has nothing to
     * return focus to; call this from the sheet's `onCloseAutoFocus`.
     */
    returnFocus: () => void;
    /** Discard the draft (reset to saved values) and leave edit mode. */
    cancel: () => void;
    /** Validate + write students and profiles (all fields, same payload as before). */
    save: () => void;
    isSaving: boolean;
    draft: ProfileDraft;
    /** Error messages keyed by schema path ("full_name", "address.city", …). */
    errors: Record<string, string>;
    fields: Record<ProfileFieldName, ProfileFieldBinding>;
    /** Fields to render in a section's sheet: the section's own fields plus any
     * other field that currently has an error (so it can be fixed in place). */
    visibleFields: (section: ProfileEditSection) => ProfileFieldName[];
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

  kyc: {
    docs: StudentKycDoc[];
    isLoading: boolean;
    /** Also true when a background refetch failed but cached data is kept. */
    isError: boolean;
    /** The documents query has data (possibly cached after a failed refetch). */
    hasData: boolean;
    retry: () => void;
    overall: KycOverallStatus;
    hasRejected: boolean;
    /** Form is open only while nothing is PENDING/VERIFIED (KycUploadForm's rule). */
    canReupload: boolean;
    /** = canEdit. Read-only students see the list but no upload form. */
    canUpload: boolean;
    /** Document type picked via a rejected row's "Re-upload" button. */
    reuploadType: string | undefined;
    setReuploadType: (type: string | undefined) => void;
    /** Spread into <KycUploadForm key={uploadFormKey} {...uploadFormProps} />. */
    uploadFormKey: string;
    uploadFormProps: {
      tenantId: string;
      propertyId: string;
      studentId: string;
      existingDocs: StudentKycDoc[];
      initialDocType: string | undefined;
      onUploaded: () => void;
    };
  };
}

export type StudentProfileResult =
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "not-linked" }
  | { status: "ready"; model: StudentProfileModel };

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useStudentProfile(): StudentProfileResult {
  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { can } = useStudentPermissions();
  const canEdit = can("profile", "edit");

  // ── Page state ──
  const [editTarget, setEditTarget] = useState<ProfileEditTarget | null>(null);
  const isEditing = editTarget !== null;
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [reuploadType, setReuploadType] = useState<string | undefined>(undefined);
  const [photoViewOpen, setPhotoViewOpen] = useState(false);

  // ── Edit form ──
  const [uploading, setUploading] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_DRAFT);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Snapshot of the values as last loaded from the DB — the stricter regex
  // checks only apply to a field once its value has changed from this
  // snapshot, so a legacy value that predates these rules (e.g. a name
  // containing a digit) never blocks saving an unrelated field.
  const originalRef = useRef<ProfileDraft>(EMPTY_DRAFT);

  // Element focused when an edit began (the section's Edit button) — the edit
  // sheet returns focus here when it closes. Captured in `beginEdit` (the click
  // handler), not in the sheet's onOpenAutoFocus: beginning an edit disables
  // that button in the same commit that mounts the sheet, so the browser may
  // already have moved focus off it by then.
  const editOpenerRef = useRef<HTMLElement | null>(null);

  function setFieldError(key: string, message: string | null) {
    setEditErrors((prev) => {
      if (message === null) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (prev[key] === message) return prev;
      return { ...prev, [key]: message };
    });
  }

  // ── Password fields ──
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});

  // ─── Data queries ─────────────────────────────────────────────────────────

  const studentQ = useQuery({
    queryKey: ["my-profile-record", userId],
    enabled: !!userId,
    queryFn: () => (userId ? fetchStudentRecord(userId) : null),
  });

  const profileQ = useQuery({
    queryKey: ["student-profile-extra", userId],
    enabled: !!userId,
    queryFn: () => {
      if (!userId) throw new Error("Not signed in");
      return fetchProfileExtra(userId);
    },
  });

  const studentId = studentQ.data?.id;
  const propertyId = studentQ.data?.property_id;

  // Called unconditionally (hooks order).
  const displayAvatarUrl = useAvatarUrl(
    isEditing ? draft.avatarPath : (studentQ.data?.photo_path ?? profileQ.data?.avatar_path),
  );

  const authUserQ = useQuery({
    queryKey: ["student-auth-user", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      return data.user;
    },
  });

  const docsQ = useQuery({
    queryKey: ["student-docs", studentId],
    enabled: !!studentId,
    queryFn: () => (studentId ? fetchStudentDocs(studentId) : []),
  });

  // KYC status can change from the Admin/Warden side (approve/reject) while
  // this page is already open — without this, the student would only see
  // the update after a manual reload or the next natural refetch. Also
  // covers a re-upload from another tab/device. Same pattern as
  // useGatePasses in lib/ops.ts.
  const docsChannelId = useId();
  useEffect(() => {
    const sId = studentId;
    if (!sId) return;
    const channel = supabase
      .channel(`student-docs-${sId}-${docsChannelId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "documents", filter: `owner_id=eq.${sId}` },
        () => qc.invalidateQueries({ queryKey: ["student-docs", sId] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [studentId, qc, docsChannelId]);

  const propertyQ = useQuery({
    queryKey: ["student-property", propertyId],
    enabled: !!propertyId,
    queryFn: () => {
      if (!propertyId) throw new Error("No property");
      return fetchPropertyName(propertyId);
    },
  });

  const allocQ = useQuery({
    queryKey: ["my-current-allocation", studentId],
    enabled: !!studentId,
    queryFn: () => (studentId ? fetchCurrentAllocation(studentId) : null),
  });

  // ─── Sync edit form from fetched data ─────────────────────────────────────

  useEffect(() => {
    const s = studentQ.data;
    const p = profileQ.data;
    if (!s || !p) return;
    const next = draftFromRecords(s, p);
    setDraft(next);
    originalRef.current = next;
  }, [studentQ.data, profileQ.data]);

  function resetDraftToSaved() {
    const s = studentQ.data;
    const p = profileQ.data;
    if (s && p) setDraft(draftFromRecords(s, p));
  }

  // ─── Avatar upload ────────────────────────────────────────────────────────

  async function handleAvatarUpload(file: File) {
    if (!userId) return;
    setUploading(true);
    try {
      const path = `${userId}/${Date.now()}-${file.name}`;
      const { error } = await supabase.storage.from("avatars").upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (error) throw error;
      setDraft((d) => ({ ...d, avatarPath: path }));
      toast.success("Photo uploaded");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not upload photo");
    } finally {
      setUploading(false);
    }
  }

  // ─── Remove photo (persists immediately) ─────────────────────────────────

  const removePhoto = useMutation({
    mutationFn: async () => {
      const sId = studentQ.data?.id;
      const pId = profileQ.data?.id;
      if (!sId || !pId) throw new Error("Missing profile records");
      const { error: sErr } = await supabase
        .from("students")
        .update({ photo_path: null })
        .eq("id", sId);
      if (sErr) throw sErr;
      const { error: pErr } = await supabase
        .from("profiles")
        .update({ avatar_path: null })
        .eq("id", pId);
      if (pErr) throw pErr;
    },
    onSuccess: () => {
      setDraft((d) => ({ ...d, avatarPath: null }));
      toast.success("Photo removed");
      qc.invalidateQueries({ queryKey: ["my-profile-record", userId] });
      qc.invalidateQueries({ queryKey: ["student-profile-extra", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove photo"),
  });

  // ─── Save profile ─────────────────────────────────────────────────────────

  const save = useMutation({
    mutationFn: async () => {
      const sId = studentQ.data?.id;
      const pId = profileQ.data?.id;
      if (!sId || !pId) throw new Error("Missing profile records");

      const parsed = studentSelfProfileSchema.safeParse({
        full_name: draft.fullName,
        phone: draft.phone,
        email: draft.email,
        date_of_birth: draft.dateOfBirth,
        gender: draft.gender || undefined,
        academic_institute: draft.academicInstitute,
        course_name: draft.courseName,
        academic_year: draft.academicYear,
        blood_group: draft.bloodGroup || undefined,
        emergency_contact_name: draft.emergencyContactName,
        emergency_contact_number: draft.emergencyContactNumber,
        address: {
          line1: draft.addrLine1,
          city: draft.addrCity,
          state: draft.addrState,
          pincode: draft.addrPincode,
        },
      });

      const fieldErrors: Record<string, string> = {};
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          // Flattened so address.city/state/pincode get their own key
          // instead of all collapsing into one unused "address" entry.
          fieldErrors[issue.path.join(".")] = issue.message;
        }
      }

      // Stricter format checks layered on top of the schema above, applied
      // only to fields that actually changed in this edit — see
      // originalRef's comment.
      const orig = originalRef.current;
      if (draft.fullName !== orig.fullName) {
        const err = requiredNameError(draft.fullName);
        if (err) fieldErrors.full_name = err;
      }
      if (draft.emergencyContactName !== orig.emergencyContactName) {
        const err = optionalNameError(draft.emergencyContactName);
        if (err) fieldErrors.emergency_contact_name = err;
      }
      if (draft.phone !== orig.phone) {
        const err = mobileNumberError(draft.phone, true);
        if (err) fieldErrors.phone = err;
      }
      if (draft.emergencyContactNumber !== orig.emergencyContactNumber) {
        const err = mobileNumberError(draft.emergencyContactNumber, false);
        if (err) fieldErrors.emergency_contact_number = err;
      }
      if (draft.addrCity !== orig.addrCity) {
        const err = placeNameError(draft.addrCity);
        if (err) fieldErrors["address.city"] = err;
      }
      if (draft.addrState !== orig.addrState) {
        const err = placeNameError(draft.addrState);
        if (err) fieldErrors["address.state"] = err;
      }
      if (draft.addrPincode !== orig.addrPincode) {
        const err = pincodeFieldError(draft.addrPincode);
        if (err) fieldErrors["address.pincode"] = err;
      }
      if (draft.email !== orig.email) {
        const err = emailFieldError(draft.email);
        if (err) fieldErrors.email = err;
      }
      if (draft.academicInstitute !== orig.academicInstitute) {
        const err = notPurelyNumericError(draft.academicInstitute, "institute name");
        if (err) fieldErrors.academic_institute = err;
      }
      if (draft.courseName !== orig.courseName) {
        const err = notPurelyNumericError(draft.courseName, "course name");
        if (err) fieldErrors.course_name = err;
      }

      if (Object.keys(fieldErrors).length > 0) {
        setEditErrors(fieldErrors);
        throw new Error(FIX_FIELDS_MESSAGE);
      }
      if (!parsed.success) {
        // Fail safe rather than silently proceed with unparsed data.
        throw new Error(FIX_FIELDS_MESSAGE);
      }
      setEditErrors({});
      const d = parsed.data;
      const avatarPath = draft.avatarPath;

      // Update students table
      const { error: sErr } = await supabase
        .from("students")
        .update({
          full_name: d.full_name,
          phone: d.phone,
          email: d.email || null,
          date_of_birth: d.date_of_birth || null,
          gender: d.gender || null,
          academic_institute: d.academic_institute || null,
          course_name: d.course_name || null,
          academic_year: d.academic_year || null,
          photo_path: avatarPath,
        })
        .eq("id", sId);
      if (sErr) throw sErr;

      // Update profiles table
      const hasAddress = d.address && Object.values(d.address).some((v) => v);
      const { error: pErr } = await supabase
        .from("profiles")
        .update({
          full_name: d.full_name, // keep synced
          phone: d.phone,
          email: d.email || null,
          date_of_birth: d.date_of_birth || null,
          gender: d.gender || null,
          blood_group: d.blood_group || null,
          emergency_contact_name: d.emergency_contact_name || null,
          emergency_contact_number: d.emergency_contact_number || null,
          address: hasAddress ? d.address : null,
          avatar_path: avatarPath, // keep synced
        })
        .eq("id", pId);
      if (pErr) throw pErr;
    },
    onSuccess: () => {
      toast.success("Profile updated successfully");
      qc.invalidateQueries({ queryKey: ["my-profile-record", userId] });
      qc.invalidateQueries({ queryKey: ["student-profile-extra", userId] });
      qc.invalidateQueries({ queryKey: ["own-profile"] });
      setEditTarget(null);
      // Deliberately no longer collapses the password form (the old page did,
      // because there both lived in one edit mode). Here the password card is
      // on the Security tab, independent of the section being saved.
    },
    onError: (e) => {
      if (e instanceof Error && e.message !== FIX_FIELDS_MESSAGE) {
        toast.error(e.message);
      }
    },
  });

  // ─── Change password ──────────────────────────────────────────────────────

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

  function beginEdit(target: ProfileEditTarget) {
    if (!canEdit) return;
    const active = typeof document === "undefined" ? null : document.activeElement;
    editOpenerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    // Always start from the saved values: the draft only ever holds edits
    // for the one section (or photo) that is open, so saving it writes every
    // other field back unchanged.
    resetDraftToSaved();
    setEditErrors({});
    setEditTarget(target);
  }

  function cancelEdit() {
    resetDraftToSaved();
    setEditErrors({});
    setEditTarget(null);
  }

  // ─── Guards ───────────────────────────────────────────────────────────────

  if (roleQ.isLoading || studentQ.isLoading || profileQ.isLoading) {
    return { status: "loading" };
  }
  if (studentQ.isSuccess && !studentQ.data) return { status: "not-linked" };
  if (roleQ.isError || studentQ.isError || profileQ.isError) {
    return {
      status: "error",
      retry: () => {
        if (roleQ.isError) void roleQ.refetch();
        if (studentQ.isError) void studentQ.refetch();
        if (profileQ.isError) void profileQ.refetch();
      },
    };
  }
  if (!studentQ.data || !profileQ.data) return { status: "not-linked" };

  // ─── Derived values ───────────────────────────────────────────────────────

  const s = studentQ.data;
  const prof = profileQ.data;
  const docs = docsQ.data ?? [];
  const authUser = authUserQ.data;
  const bed = allocQ.data?.bed ?? null;
  const addr = parseProfileAddress(prof.address);

  const isActive = s.status === "ACTIVE";
  const initial = (isEditing ? draft.fullName : s.full_name).trim()[0]?.toUpperCase() ?? "S";

  const original = originalRef.current;
  function bindField(name: ProfileFieldName): ProfileFieldBinding {
    const check = LIVE_FIELD_CHECK[name];
    const errorKey = PROFILE_FIELD_META[name].errorKey;
    const value = draft[name];
    return {
      value,
      error: editErrors[errorKey],
      onChange: (v) => {
        setDraft((d) => ({ ...d, [name]: v }));
        if (check) setFieldError(errorKey, check(v));
      },
      onBlur: () => {
        if (check && value !== original[name]) setFieldError(errorKey, check(value));
      },
    };
  }
  const fields: Record<ProfileFieldName, ProfileFieldBinding> = {
    fullName: bindField("fullName"),
    dateOfBirth: bindField("dateOfBirth"),
    gender: bindField("gender"),
    phone: bindField("phone"),
    email: bindField("email"),
    bloodGroup: bindField("bloodGroup"),
    academicInstitute: bindField("academicInstitute"),
    courseName: bindField("courseName"),
    academicYear: bindField("academicYear"),
    emergencyContactName: bindField("emergencyContactName"),
    emergencyContactNumber: bindField("emergencyContactNumber"),
    addrLine1: bindField("addrLine1"),
    addrCity: bindField("addrCity"),
    addrState: bindField("addrState"),
    addrPincode: bindField("addrPincode"),
  };

  const errorFieldNames = PROFILE_FIELD_NAMES.filter(
    (name) => editErrors[PROFILE_FIELD_META[name].errorKey] !== undefined,
  );

  const kycRejected = docs.some((d) => d.verification_status === "REJECTED");
  // Same rule as KycUploadForm: the form is open only while nothing is
  // pending review or verified, so only then does "Re-upload" have a target.
  const canReupload = !docs.some(
    (d) => d.verification_status === "PENDING" || d.verification_status === "VERIFIED",
  );

  const savedAvatarPath = s.photo_path || prof.avatar_path;

  const model: StudentProfileModel = {
    student: s,
    profile: prof,
    canEdit,
    identity: {
      fullName: s.full_name,
      admissionNumber: s.admission_number,
      initial,
      status: s.status,
      isActive,
      statusPresentation: studentStatusPresentation(s.status),
      joinedOn: formatProfileDate(s.joined_at),
    },
    placement: {
      propertyName: propertyQ.data?.name ?? null,
      blockName: bed?.block?.name ?? null,
      roomNumber: bed?.room?.room_number ?? null,
      bedCode: bed?.code ?? null,
      floorName: bed?.floor?.name ?? null,
      isAllocated: !!bed,
      isLoading: propertyQ.isLoading || allocQ.isLoading,
      isError: propertyQ.isError || allocQ.isError,
      allocError: allocQ.isError,
      propertyError: propertyQ.isError,
      retry: () => {
        if (propertyQ.isError) void propertyQ.refetch();
        if (allocQ.isError) void allocQ.refetch();
      },
    },
    personal: {
      fullName: s.full_name,
      dateOfBirth: formatProfileDate(s.date_of_birth),
      gender: genderLabel(s.gender),
      phone: s.phone,
      email: s.email,
      bloodGroup: prof.blood_group,
    },
    academic: {
      institute: s.academic_institute,
      course: s.course_name,
      academicYear: s.academic_year,
    },
    emergency: {
      name: prof.emergency_contact_name,
      number: prof.emergency_contact_number,
    },
    address: {
      parts: addr,
      display: formatProfileAddress(addr),
    },
    account: {
      email: s.email,
      authEmail: authUser?.email ?? null,
      isEmailVerified: !!authUser?.email_confirmed_at,
      lastLogin: formatProfileDateTime(authUser?.last_sign_in_at),
      isLoading: authUserQ.isLoading,
      isError: authUserQ.isError,
      retry: () => void authUserQ.refetch(),
      user: authUser,
    },
    photo: {
      displayUrl: displayAvatarUrl,
      fileInputRef,
      onFileSelected: (file) => void handleAvatarUpload(file),
      isUploading: uploading,
      isRemoving: removePhoto.isPending,
      isEditingPhoto: editTarget === "photo",
      hasPendingChange: editTarget === "photo" && draft.avatarPath !== savedAvatarPath,
      startChange: () => {
        if (!canEdit) return;
        // Picking again during a photo edit keeps the edit (no draft reset).
        if (editTarget !== "photo") beginEdit("photo");
        fileInputRef.current?.click();
      },
      remove: () => {
        if (!canEdit) return;
        removePhoto.mutate();
      },
      isViewOpen: photoViewOpen,
      setViewOpen: setPhotoViewOpen,
    },
    edit: {
      target: editTarget,
      canBegin: canEdit && editTarget === null,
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
        const own = PROFILE_SECTION_FIELDS[section];
        return [...own, ...errorFieldNames.filter((name) => !own.includes(name))];
      },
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
    kyc: {
      docs,
      isLoading: docsQ.isLoading,
      isError: docsQ.isError,
      hasData: docsQ.data !== undefined,
      retry: () => void docsQ.refetch(),
      overall: kycOverallStatus(docs),
      hasRejected: kycRejected,
      canReupload,
      canUpload: canEdit,
      reuploadType,
      setReuploadType,
      uploadFormKey: reuploadType ?? "default",
      uploadFormProps: {
        tenantId: s.tenant_id,
        propertyId: s.property_id,
        studentId: s.id,
        existingDocs: docs,
        initialDocType: reuploadType,
        onUploaded: () => {
          setReuploadType(undefined);
          void docsQ.refetch();
        },
      },
    },
  };

  return { status: "ready", model };
}
