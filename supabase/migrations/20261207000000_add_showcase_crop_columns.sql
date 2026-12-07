-- ==============================================================================
-- SRI LAXMI NARASIMHA BAKERY
-- Migration: 20261207000000_add_showcase_crop_columns.sql
-- Purpose: Add non-destructive desktop_crop and mobile_crop JSONB columns to
--          public.promotions so administrators can independently position and
--          zoom Hero Showcase images for desktop and mobile viewports while
--          preserving the original uploaded image_url.
-- ==============================================================================

ALTER TABLE public.promotions
    ADD COLUMN IF NOT EXISTS desktop_crop JSONB DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS mobile_crop JSONB DEFAULT NULL;
