-- =============================================================================
-- B0 (Mobile v2 backend contract section 0.6): backend capability registry.
--
-- Several contract items have no callable surface (triggers and policies: B1, B13, B14, B15, B20,
-- B21, S4), so mobile cannot probe for them. Every later 20261208* migration ends with
--   INSERT INTO public.backend_capabilities (key) VALUES ('Bxx') ON CONFLICT DO NOTHING;
-- and mobile reads `select key from backend_capabilities` (anon before login, authenticated after) to
-- decide which flows are live. A missing table (PGRST205 / 42P01) means "nothing deployed".
--
-- Platform metadata, not tenant data: no tenant_id. Readable by anon and authenticated; there are no
-- INSERT / UPDATE / DELETE policies and no write grants for those roles, so rows are written only by
-- migrations (table owner) or the service role.
--
-- This file must sort before 20261208090100: every later migration in the batch writes to this table
-- on its last statement and would fail (and roll back) without it.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.backend_capabilities (
  key              text        PRIMARY KEY,
  contract_version integer     NOT NULL DEFAULT 1,
  deployed_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT backend_capabilities_key_format CHECK (key ~ '^[A-Z][A-Z0-9_]{0,31}$')
);

COMMENT ON TABLE public.backend_capabilities IS
  'Mobile v2 backend contract items deployed to this database (B0..B22, S4). Written only by migrations.';

ALTER TABLE public.backend_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backend_capabilities FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "backend capabilities readable" ON public.backend_capabilities;
CREATE POLICY "backend capabilities readable" ON public.backend_capabilities
  FOR SELECT TO anon, authenticated
  USING (true);

-- Supabase grants table privileges to anon/authenticated by default: take them all back, then give
-- SELECT only.
REVOKE ALL ON public.backend_capabilities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.backend_capabilities TO anon, authenticated;
GRANT ALL ON public.backend_capabilities TO service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B0') ON CONFLICT DO NOTHING;
