-- =============================================================================
-- QA BWR-2 / contract S5 follow-up (Phase 7, 2026-12-08): check_rate_limit is service_role only.
--
-- Why: 20260731120756_grant_check_rate_limit_to_anon_authenticated.sql granted EXECUTE on the generic
-- SECURITY DEFINER public.check_rate_limit(bucket, limit, window) to anon and authenticated, and the
-- caller chooses the bucket key and the limit. With B6 the Auth send-sms-hook gates EVERY OTP SMS on the
-- bucket 'otp-hook:<last 10 digits>', so anyone holding the public anon key could call
-- rpc('check_rate_limit', {p_bucket_key: 'otp-hook:9876543210', p_limit: 1, ...}) a few times per
-- 10-minute window and keep that phone from receiving any login OTP (web, mobile send-phone-otp or a
-- direct signInWithOtp), indefinitely. Before B6 only the 'otp:' bucket could be pre-drained.
--
-- After this migration only service_role may execute it. Every caller already uses a service-role
-- client: web public-lead.functions.ts, student.functions.ts and (from this change) auth-otp.functions.ts
-- sendPhoneOtp; Edge Functions _shared/http.ts checkRateLimit, gate-scan, razorpay-create-order and
-- send-sms-hook. No SQL function calls it, and the mobile app does not.
--
-- DEPLOY ORDER: publish the web change to src/lib/auth-otp.functions.ts (service-role check_rate_limit)
-- BEFORE or together with this migration. Applied first, web phone OTP fails with "permission denied"
-- (the same break 20260717074011 caused and 20260731120756 papered over).
-- Re-runnable. Must sort after 20260731120756 (it does) so a replay ends revoked.
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;
