-- ==============================================================================
-- Migration: 20261126000000_grant_service_role_orders_select.sql
-- Description: Grant table-level SELECT permission on public.orders to service_role.
--
-- Allows the Cashfree Edge Function (`create-cashfree-order`) service-role client
-- to retrieve order/customer details (customer_name, customer_email, customer_phone)
-- for orders awaiting payment without encountering table permission error 42501.
-- Row Level Security (RLS) remains fully active. No permissions granted to anon or authenticated.
-- ==============================================================================

GRANT SELECT ON TABLE public.orders TO service_role;
