-- ==============================================================================
-- SRI LAXMI NARASIMHA BAKERY - MIGRATION
-- Migration: 20261129000000_drop_dormant_admin_payments_update_policy.sql
-- Purpose: Defense-in-depth cleanup: Remove dormant RLS UPDATE policy on public.payments.
--
-- Rationale:
--   Payment status and lifecycle transitions are strictly governed server-side by
--   the verified webhook via security definer RPCs under service_role.
--   Direct UPDATE on public.payments is not permitted by client roles.
--   Dropping this unused policy eliminates the latent possibility of direct client
--   mutation if table-level UPDATE grants were ever broadly extended to authenticated users.
-- ==============================================================================

DROP POLICY IF EXISTS "Payments are updateable by admin" ON public.payments;
