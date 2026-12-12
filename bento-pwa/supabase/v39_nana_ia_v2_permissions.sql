-- ============================================================================
-- v39: Permiso granular can_use_nana para Nana IA v2 (Admin y Jefe de Cocina)
-- ============================================================================

UPDATE public.staff_roles
SET permissions = jsonb_set(COALESCE(permissions, '{}'::jsonb), '{can_use_nana}', 'true'::jsonb, true),
    updated_at = now()
WHERE id IN ('admin', 'head_chef');

UPDATE public.staff_roles
SET permissions = jsonb_set(COALESCE(permissions, '{}'::jsonb), '{can_use_nana}', 'false'::jsonb, true),
    updated_at = now()
WHERE id NOT IN ('admin', 'head_chef');
