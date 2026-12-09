-- ============================================================================
-- v27_staff_profiles_pin_and_traceability.sql
-- Sistema de Perfiles de Usuario (5 roles), Operarios con PIN bcrypt (4 dígitos),
-- RPCs SECURITY DEFINER (sin exponer hashes), trazabilidad en TPV/Caja,
-- configuración de seguridad en app_settings y activación de RLS en menu_items.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── 1. Tabla de Roles / Perfiles Granulares ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.staff_roles (
  id                    text PRIMARY KEY,
  label                 text NOT NULL,
  description           text DEFAULT '',
  is_system             boolean NOT NULL DEFAULT true,
  default_landing_route text NOT NULL DEFAULT '/',
  sort_order            integer NOT NULL DEFAULT 10,
  permissions           jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read staff_roles" ON public.staff_roles;
CREATE POLICY "Allow read staff_roles"
  ON public.staff_roles FOR SELECT
  TO public
  USING (true);

-- ── 2. Tabla de Operarios (pin_hash protegido: SIN SELECT directo al cliente)
CREATE TABLE IF NOT EXISTS public.staff_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  avatar_emoji    text NOT NULL DEFAULT '👤',
  avatar_color    text NOT NULL DEFAULT '#0c1c2e',
  role_id         text NOT NULL REFERENCES public.staff_roles(id) ON UPDATE CASCADE,
  pin_hash        text NOT NULL,
  is_active       boolean NOT NULL DEFAULT true,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;

-- Ninguna política SELECT/INSERT/UPDATE/DELETE directa para anon/authenticated:
-- todo acceso pasa por RPCs SECURITY DEFINER para garantizar que pin_hash
-- nunca pueda leerse ni filtrarse al navegador.
DROP POLICY IF EXISTS "Deny direct access staff_members" ON public.staff_members;

-- ── 3. Sembrar los 5 Roles Base (Matriz Confirmada) ──────────────────────────
INSERT INTO public.staff_roles (id, label, description, is_system, default_landing_route, sort_order, permissions)
VALUES
  (
    'admin',
    'Administrador / Desarrollador',
    'Acceso total a gestión, finanzas, costes, caja, usuarios y ajustes del sistema.',
    true,
    '/',
    1,
    '{
      "sections": {
        "home": true,
        "pos": true,
        "bento-teishoku": true,
        "preparations": true,
        "warehouse": true,
        "contacts": true,
        "flyers": true,
        "analytics": true,
        "settings": true
      },
      "warehouse_tabs": { "catalog": true, "stock": true },
      "contacts_tabs": { "providers": true, "customers": true },
      "analytics_tabs": { "sales": true, "mrp": true, "financial": true },
      "can_view_costs": true,
      "can_edit_catalog": true,
      "can_edit_recipes": true,
      "can_create_supplier_orders": true,
      "can_apply_discounts": true,
      "can_void_orders": true,
      "can_manage_cash_register": true,
      "can_manage_users_settings": true
    }'::jsonb
  ),
  (
    'head_chef',
    'Jefe de Cocina',
    'Mando de cocina: escandallos, costes, almacén completo, pedidos a proveedores y operativa TPV.',
    true,
    '/',
    2,
    '{
      "sections": {
        "home": true,
        "pos": true,
        "bento-teishoku": true,
        "preparations": true,
        "warehouse": true,
        "contacts": true,
        "flyers": false,
        "analytics": false,
        "settings": false
      },
      "warehouse_tabs": { "catalog": true, "stock": true },
      "contacts_tabs": { "providers": true, "customers": false },
      "analytics_tabs": { "sales": false, "mrp": false, "financial": false },
      "can_view_costs": true,
      "can_edit_catalog": true,
      "can_edit_recipes": true,
      "can_create_supplier_orders": true,
      "can_apply_discounts": true,
      "can_void_orders": true,
      "can_manage_cash_register": true,
      "can_manage_users_settings": false
    }'::jsonb
  ),
  (
    'cook',
    'Cocinero',
    'Operativo de cocina: recetas y fichas técnicas sin costes ni precios, y control de stock.',
    true,
    '/preparations',
    3,
    '{
      "sections": {
        "home": true,
        "pos": true,
        "bento-teishoku": true,
        "preparations": true,
        "warehouse": true,
        "contacts": false,
        "flyers": false,
        "analytics": false,
        "settings": false
      },
      "warehouse_tabs": { "catalog": false, "stock": true },
      "contacts_tabs": { "providers": false, "customers": false },
      "analytics_tabs": { "sales": false, "mrp": false, "financial": false },
      "can_view_costs": false,
      "can_edit_catalog": false,
      "can_edit_recipes": false,
      "can_create_supplier_orders": false,
      "can_apply_discounts": false,
      "can_void_orders": false,
      "can_manage_cash_register": false,
      "can_manage_users_settings": false
    }'::jsonb
  ),
  (
    'floor_manager',
    'Responsable de Sala',
    'Mando de sala: TPV, descuentos, anulaciones, caja Z, pedidos de reposición e historial de ventas del equipo.',
    true,
    '/pos',
    4,
    '{
      "sections": {
        "home": true,
        "pos": true,
        "bento-teishoku": false,
        "preparations": false,
        "warehouse": true,
        "contacts": true,
        "flyers": false,
        "analytics": true,
        "settings": false
      },
      "warehouse_tabs": { "catalog": false, "stock": true },
      "contacts_tabs": { "providers": true, "customers": true },
      "analytics_tabs": { "sales": true, "mrp": false, "financial": false },
      "can_view_costs": false,
      "can_edit_catalog": false,
      "can_edit_recipes": false,
      "can_create_supplier_orders": true,
      "can_apply_discounts": true,
      "can_void_orders": true,
      "can_manage_cash_register": true,
      "can_manage_users_settings": false
    }'::jsonb
  ),
  (
    'waiter',
    'Camarero',
    'Operativo de sala: toma de comandas, cobro TPV y consulta/asignación de clientes.',
    true,
    '/pos',
    5,
    '{
      "sections": {
        "home": false,
        "pos": true,
        "bento-teishoku": false,
        "preparations": false,
        "warehouse": false,
        "contacts": true,
        "flyers": false,
        "analytics": false,
        "settings": false
      },
      "warehouse_tabs": { "catalog": false, "stock": false },
      "contacts_tabs": { "providers": false, "customers": true },
      "analytics_tabs": { "sales": false, "mrp": false, "financial": false },
      "can_view_costs": false,
      "can_edit_catalog": false,
      "can_edit_recipes": false,
      "can_create_supplier_orders": false,
      "can_apply_discounts": false,
      "can_void_orders": false,
      "can_manage_cash_register": false,
      "can_manage_users_settings": false
    }'::jsonb
  )
ON CONFLICT (id) DO NOTHING;

-- ── 4. Sembrar los 6 Operarios Iniciales (PINs temporales hasheados con bcrypt)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff_members LIMIT 1) THEN
    INSERT INTO public.staff_members (name, avatar_emoji, avatar_color, role_id, pin_hash, is_active)
    VALUES
      ('Jordi',               '👨‍💻', '#0c1c2e', 'admin',         extensions.crypt('1111', extensions.gen_salt('bf')), true),
      ('Ako',                 '👩‍🍳', '#b91c1c', 'admin',         extensions.crypt('2222', extensions.gen_salt('bf')), true),
      ('Jefe de Cocina',      '🔥',   '#d97706', 'head_chef',     extensions.crypt('3333', extensions.gen_salt('bf')), true),
      ('Cocinero',            '🔪',   '#059669', 'cook',          extensions.crypt('4444', extensions.gen_salt('bf')), true),
      ('Responsable de Sala', '🛎️',  '#2563eb', 'floor_manager', extensions.crypt('5555', extensions.gen_salt('bf')), true),
      ('Camarero',            '🍱',   '#7c3aed', 'waiter',        extensions.crypt('6666', extensions.gen_salt('bf')), true);
  END IF;
END $$;

-- ── 5. RPCs SECURITY DEFINER (Directorio seguro, verificación PIN y gestión) ─

CREATE OR REPLACE FUNCTION public.list_staff_directory(p_include_inactive boolean DEFAULT false)
RETURNS TABLE (
  id                    uuid,
  name                  text,
  avatar_emoji          text,
  avatar_color          text,
  role_id               text,
  role_label            text,
  default_landing_route text,
  is_active             boolean,
  last_login_at         timestamptz,
  created_at            timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT
    m.id,
    m.name,
    m.avatar_emoji,
    m.avatar_color,
    m.role_id,
    r.label AS role_label,
    r.default_landing_route,
    m.is_active,
    m.last_login_at,
    m.created_at
  FROM public.staff_members m
  JOIN public.staff_roles r ON r.id = m.role_id
  WHERE (p_include_inactive OR m.is_active = true)
  ORDER BY r.sort_order ASC, m.created_at ASC, m.name ASC;
$$;

GRANT EXECUTE ON FUNCTION public.list_staff_directory(boolean) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.verify_staff_pin(p_staff_id uuid, p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_member       public.staff_members%ROWTYPE;
  v_role         public.staff_roles%ROWTYPE;
  v_clean_pin    text;
  v_remaining_s  integer;
BEGIN
  v_clean_pin := COALESCE(TRIM(p_pin), '');
  IF length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El PIN debe tener 4 dígitos numéricos.');
  END IF;

  SELECT * INTO v_member
  FROM public.staff_members
  WHERE id = p_staff_id;

  IF NOT FOUND OR NOT v_member.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Operario no disponible o desactivado.');
  END IF;

  IF v_member.locked_until IS NOT NULL AND v_member.locked_until > now() THEN
    v_remaining_s := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_member.locked_until - now())))::integer);
    RETURN jsonb_build_object(
      'ok', false,
      'locked', true,
      'retry_after_seconds', v_remaining_s,
      'error', format('Demasiados intentos. Espera %s segundos.', v_remaining_s)
    );
  END IF;

  IF extensions.crypt(v_clean_pin, v_member.pin_hash) = v_member.pin_hash THEN
    UPDATE public.staff_members
    SET failed_attempts = 0,
        locked_until = NULL,
        last_login_at = now(),
        updated_at = now()
    WHERE id = v_member.id;

    SELECT * INTO v_role FROM public.staff_roles WHERE id = v_member.role_id;

    RETURN jsonb_build_object(
      'ok', true,
      'staff', jsonb_build_object(
        'id', v_member.id,
        'name', v_member.name,
        'avatar_emoji', v_member.avatar_emoji,
        'avatar_color', v_member.avatar_color,
        'role_id', v_member.role_id,
        'role_label', v_role.label,
        'default_landing_route', v_role.default_landing_route,
        'permissions', v_role.permissions
      )
    );
  ELSE
    IF v_member.failed_attempts + 1 >= 5 THEN
      UPDATE public.staff_members
      SET failed_attempts = 0,
          locked_until = now() + interval '2 minutes',
          updated_at = now()
      WHERE id = v_member.id;
      RETURN jsonb_build_object(
        'ok', false,
        'locked', true,
        'retry_after_seconds', 120,
        'error', '5 intentos fallidos. Usuario bloqueado 2 minutos.'
      );
    ELSE
      UPDATE public.staff_members
      SET failed_attempts = failed_attempts + 1,
          updated_at = now()
      WHERE id = v_member.id;
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'PIN incorrecto.',
        'attempts_left', 5 - (v_member.failed_attempts + 1)
      );
    END IF;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_staff_pin(uuid, text) TO anon, authenticated;

-- Helper para verificar que quien ejecuta cambios administrativos tiene permiso
CREATE OR REPLACE FUNCTION public.is_staff_admin(p_staff_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.staff_members m
    JOIN public.staff_roles r ON r.id = m.role_id
    WHERE m.id = p_staff_id
      AND m.is_active = true
      AND (m.role_id = 'admin' OR COALESCE((r.permissions->>'can_manage_users_settings')::boolean, false) = true)
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_staff_member(
  p_admin_staff_id uuid,
  p_id             uuid DEFAULT NULL,
  p_name           text DEFAULT NULL,
  p_role_id        text DEFAULT NULL,
  p_avatar_emoji   text DEFAULT '👤',
  p_avatar_color   text DEFAULT '#0c1c2e',
  p_pin            text DEFAULT NULL,
  p_is_active      boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_name text;
  v_clean_pin  text;
  v_saved_id   uuid;
  v_active_admins integer;
BEGIN
  IF NOT public.is_staff_admin(p_admin_staff_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo un Administrador puede gestionar usuarios.');
  END IF;

  v_clean_name := COALESCE(TRIM(p_name), '');
  IF length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El nombre debe tener al menos 2 caracteres.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.staff_roles WHERE id = p_role_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Rol no válido.');
  END IF;

  v_clean_pin := NULLIF(TRIM(COALESCE(p_pin, '')), '');
  IF v_clean_pin IS NOT NULL AND (length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El PIN debe ser de exactamente 4 dígitos numéricos.');
  END IF;

  IF p_id IS NULL THEN
    IF v_clean_pin IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Indica un PIN inicial de 4 dígitos para el nuevo operario.');
    END IF;

    INSERT INTO public.staff_members (name, role_id, avatar_emoji, avatar_color, pin_hash, is_active)
    VALUES (
      v_clean_name,
      p_role_id,
      COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), '👤'),
      COALESCE(NULLIF(TRIM(p_avatar_color), ''), '#0c1c2e'),
      extensions.crypt(v_clean_pin, extensions.gen_salt('bf')),
      COALESCE(p_is_active, true)
    )
    RETURNING id INTO v_saved_id;
  ELSE
    -- Evitar dejar el sistema sin ningún administrador activo
    IF COALESCE(p_is_active, true) = false OR p_role_id <> 'admin' THEN
      SELECT COUNT(*) INTO v_active_admins
      FROM public.staff_members
      WHERE role_id = 'admin' AND is_active = true AND id <> p_id;
      IF v_active_admins = 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Debe quedar al menos un Administrador activo.');
      END IF;
    END IF;

    UPDATE public.staff_members
    SET name         = v_clean_name,
        role_id      = p_role_id,
        avatar_emoji = COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), avatar_emoji),
        avatar_color = COALESCE(NULLIF(TRIM(p_avatar_color), ''), avatar_color),
        is_active    = COALESCE(p_is_active, is_active),
        pin_hash     = CASE WHEN v_clean_pin IS NOT NULL THEN extensions.crypt(v_clean_pin, extensions.gen_salt('bf')) ELSE pin_hash END,
        failed_attempts = CASE WHEN v_clean_pin IS NOT NULL THEN 0 ELSE failed_attempts END,
        locked_until    = CASE WHEN v_clean_pin IS NOT NULL THEN NULL ELSE locked_until END,
        updated_at   = now()
    WHERE id = p_id
    RETURNING id INTO v_saved_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_saved_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_staff_role(
  p_admin_staff_id        uuid,
  p_role_id               text,
  p_label                 text,
  p_description           text,
  p_default_landing_route text,
  p_permissions           jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_perms jsonb;
BEGIN
  IF NOT public.is_staff_admin(p_admin_staff_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo un Administrador puede editar perfiles.');
  END IF;

  v_perms := COALESCE(p_permissions, '{}'::jsonb);

  -- Blindaje anti-bloqueo para el perfil admin
  IF p_role_id = 'admin' THEN
    v_perms := jsonb_set(v_perms, '{can_manage_users_settings}', 'true'::jsonb, true);
    v_perms := jsonb_set(v_perms, '{sections,settings}', 'true'::jsonb, true);
  END IF;

  UPDATE public.staff_roles
  SET label                 = COALESCE(NULLIF(TRIM(p_label), ''), label),
      description           = COALESCE(p_description, description),
      default_landing_route = COALESCE(NULLIF(TRIM(p_default_landing_route), ''), default_landing_route),
      permissions           = v_perms,
      updated_at            = now()
  WHERE id = p_role_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Perfil no encontrado.');
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_staff_role(uuid, text, text, text, text, jsonb) TO anon, authenticated;

-- ── 6. Trazabilidad en public.orders y public.cash_register_sessions ─────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS staff_id   uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS staff_name text;

CREATE INDEX IF NOT EXISTS idx_orders_staff_id ON public.orders(staff_id);

ALTER TABLE public.cash_register_sessions
  ADD COLUMN IF NOT EXISTS opened_by_id   uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS opened_by_name text,
  ADD COLUMN IF NOT EXISTS closed_by_id   uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS closed_by_name text;

-- ── 7. Configuración de seguridad en public.app_settings ─────────────────────
INSERT INTO public.app_settings (key, value)
VALUES (
  'security_config',
  '{"allowLegacyMasterKey": true, "autoLockMinutes": 0}'::jsonb
)
ON CONFLICT (key) DO NOTHING;

-- ── 8. Activar RLS en menu_items (manteniendo lectura pública para la carta) ─
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;

-- Publicar cambios de staff_roles en Realtime (opcional para sincronizar permisos en vivo)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff_roles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_roles;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
