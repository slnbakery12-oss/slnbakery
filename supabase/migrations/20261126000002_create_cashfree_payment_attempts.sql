-- ==============================================================================
-- SRI LAXMI NARASIMHA BAKERY
-- Migration: 20261126000002_create_cashfree_payment_attempts.sql
-- Purpose: Create cashfree_payment_attempts table to securely track individual
--          Cashfree gateway attempts (SUCCESS, FAILED, USER_DROPPED) in an
--          isolated, append-only audit trail without mutating payments.status
--          or blocking customer checkout retries.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.cashfree_payment_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    cf_order_id TEXT NOT NULL,
    cf_payment_id TEXT,
    event_type TEXT NOT NULL,
    attempt_status TEXT NOT NULL,
    amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'INR',
    error_code TEXT,
    error_description TEXT,
    payment_method TEXT,
    idempotency_key TEXT NOT NULL,
    event_time TIMESTAMPTZ,
    raw_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    CONSTRAINT uq_cashfree_attempts_idempotency UNIQUE (idempotency_key)
);

-- Performance and lookup indexes
CREATE INDEX IF NOT EXISTS idx_cashfree_attempts_order_id 
    ON public.cashfree_payment_attempts(order_id);

CREATE INDEX IF NOT EXISTS idx_cashfree_attempts_cf_payment_id 
    ON public.cashfree_payment_attempts(cf_payment_id) 
    WHERE cf_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cashfree_attempts_created_at 
    ON public.cashfree_payment_attempts(created_at DESC);

-- Enable Row Level Security
ALTER TABLE public.cashfree_payment_attempts ENABLE ROW LEVEL SECURITY;

-- Staff/Admin access policy only (Protects raw gateway payloads and customer telemetry)
CREATE POLICY "Cashfree attempts are readable only by staff and admin"
    ON public.cashfree_payment_attempts
    FOR SELECT TO authenticated
    USING (public.is_staff_or_admin());

-- Revoke mutating privileges from all roles to override default privileges
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.cashfree_payment_attempts FROM PUBLIC, anon, authenticated, service_role;

-- Permissions
-- Authenticated users (staff/admin) can read rows subject to the RLS policy above
GRANT SELECT ON TABLE public.cashfree_payment_attempts TO authenticated;

-- Service role (Edge Functions) requires SELECT and INSERT to check and record attempts
GRANT SELECT, INSERT ON TABLE public.cashfree_payment_attempts TO service_role;

-- Immutability Trigger: Guarantees append-only behavior by rejecting UPDATE and DELETE operations
CREATE OR REPLACE FUNCTION public.prevent_cashfree_attempts_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Audit violation: cashfree_payment_attempts is strictly append-only. UPDATE and DELETE operations are forbidden.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_cashfree_attempts_immutability ON public.cashfree_payment_attempts;
CREATE TRIGGER trg_protect_cashfree_attempts_immutability
    BEFORE UPDATE OR DELETE ON public.cashfree_payment_attempts
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_cashfree_attempts_modification();
