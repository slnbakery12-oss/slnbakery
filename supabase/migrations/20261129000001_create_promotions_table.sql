-- ==============================================================================
-- SRI LAXMI NARASIMHA BAKERY
-- Migration: 20261129000001_create_promotions_table.sql
-- Purpose: Create public.promotions table for Admin-controlled Homepage Showcase
--          with granular Row Level Security (RLS) policies and ordering indexes.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABLE DEFINITION
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.promotions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    badge_text TEXT,
    heading TEXT NOT NULL,
    description TEXT,
    image_url TEXT NOT NULL,
    button_label TEXT NOT NULL DEFAULT 'Explore Treats',
    button_destination TEXT NOT NULL DEFAULT '/shop',
    featured_product_id BIGINT REFERENCES public.products(id) ON DELETE SET NULL,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. INDEXES
-- ------------------------------------------------------------------------------
-- Composite index for fast querying of active showcase slides sorted by display_order
CREATE INDEX IF NOT EXISTS idx_promotions_active_order
ON public.promotions(is_active, display_order ASC);

-- Foreign key lookup index on featured_product_id
CREATE INDEX IF NOT EXISTS idx_promotions_featured_product
ON public.promotions(featured_product_id)
WHERE featured_product_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. AUTOMATIC UPDATED_AT TRIGGER
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_promotions_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_promotions_updated_at ON public.promotions;
CREATE TRIGGER trg_promotions_updated_at
    BEFORE UPDATE ON public.promotions
    FOR EACH ROW
    EXECUTE FUNCTION public.set_promotions_updated_at();

-- ------------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;

-- Policy A: SELECT (Read)
-- Customers & anonymous visitors can view only active promotions.
-- Authenticated administrators can view all promotions (including inactive drafts).
DROP POLICY IF EXISTS "Active promotions publicly readable or all by admin" ON public.promotions;
CREATE POLICY "Active promotions publicly readable or all by admin"
ON public.promotions
FOR SELECT
TO anon, authenticated
USING (
    is_active = true
    OR public.is_admin()
);

-- Policy B: INSERT (Create)
-- Only verified administrators can insert new showcase promotions.
DROP POLICY IF EXISTS "Admins can insert promotions" ON public.promotions;
CREATE POLICY "Admins can insert promotions"
ON public.promotions
FOR INSERT
TO authenticated
WITH CHECK (
    public.is_admin()
);

-- Policy C: UPDATE (Modify)
-- Only verified administrators can update existing showcase promotions.
DROP POLICY IF EXISTS "Admins can update promotions" ON public.promotions;
CREATE POLICY "Admins can update promotions"
ON public.promotions
FOR UPDATE
TO authenticated
USING (
    public.is_admin()
)
WITH CHECK (
    public.is_admin()
);

-- Policy D: DELETE (Remove)
-- Only verified administrators can delete showcase promotions.
DROP POLICY IF EXISTS "Admins can delete promotions" ON public.promotions;
CREATE POLICY "Admins can delete promotions"
ON public.promotions
FOR DELETE
TO authenticated
USING (
    public.is_admin()
);

-- ------------------------------------------------------------------------------
-- 5. TABLE PRIVILEGES (DEFENSE-IN-DEPTH)
-- ------------------------------------------------------------------------------
-- 1. Revoke ALL table privileges from PUBLIC, anon, and authenticated
REVOKE ALL PRIVILEGES ON TABLE public.promotions FROM PUBLIC, anon, authenticated;

-- 2. Grant SELECT to anon and authenticated (rows strictly filtered by RLS)
GRANT SELECT ON TABLE public.promotions TO anon, authenticated;

-- 3. Grant INSERT, UPDATE, and DELETE to authenticated (mutations strictly gated by RLS public.is_admin())
GRANT INSERT, UPDATE, DELETE ON TABLE public.promotions TO authenticated;

-- 4. Grant ALL privileges to service_role
GRANT ALL PRIVILEGES ON TABLE public.promotions TO service_role;
