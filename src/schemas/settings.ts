import { z } from "zod";

import { emailSchema, phoneSchema } from "@/schemas/auth";
import { propertyFormSchema } from "@/schemas/hostel";

/**
 * Admin Settings: one schema per form, used by both the Settings page and the server functions
 * (updatePropertySettings / updateOrganization in src/lib/admin-staff.functions.ts).
 */

/** Indian GSTIN: 2-digit state code, PAN (5 letters, 4 digits, 1 letter), entity no., "Z", check. */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** "" -> undefined, so an empty optional field means "not set". */
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const propertySettingsSchema = z.object({
  property_id: z.string().uuid(),
  timezone: propertyFormSchema.shape.timezone.optional(),
  curfew_time: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Enter a valid curfew time (HH:MM)")
    .optional(),
});
export type PropertySettingsInput = z.infer<typeof propertySettingsSchema>;

/** The organization's registered (legal) address, stored in organizations.registered_address. */
export const registeredAddressSchema = z.object({
  line1: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  line2: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  city: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  state: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  postal_code: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(/^[1-9][0-9]{5}$/, "Enter a valid 6-digit PIN code")
      .optional(),
  ),
});
export type RegisteredAddress = z.infer<typeof registeredAddressSchema>;

export const organizationSettingsSchema = z.object({
  organization_id: z.string().uuid(),
  legal_name: z.preprocess(
    blankToUndefined,
    z.string().trim().min(2, "Enter the legal name (at least 2 characters)").max(200).optional(),
  ),
  gstin: z.preprocess(
    (v) => (typeof v === "string" ? blankToUndefined(v.trim().toUpperCase()) : v),
    z
      .string()
      .regex(GSTIN_REGEX, "Enter a valid 15-character GSTIN, e.g. 22AAAAA0000A1Z5")
      .optional(),
  ),
  billing_email: z.preprocess(blankToUndefined, emailSchema.optional()),
  billing_phone: z.preprocess(
    (v) => (typeof v === "string" ? blankToUndefined(v.replace(/[\s()-]/g, "")) : v),
    phoneSchema.optional(),
  ),
  registered_address: registeredAddressSchema,
});
export type OrganizationSettingsInput = z.infer<typeof organizationSettingsSchema>;

/** Reads a stored registered_address (JSON of any shape) into the form's fields. */
export function readRegisteredAddress(value: unknown): Required<{
  [K in keyof RegisteredAddress]: string;
}> {
  const obj = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const get = (k: string) => {
    const v = (obj as Record<string, unknown>)[k];
    return typeof v === "string" ? v : "";
  };
  return {
    line1: get("line1"),
    line2: get("line2"),
    city: get("city"),
    state: get("state"),
    postal_code: get("postal_code"),
  };
}
