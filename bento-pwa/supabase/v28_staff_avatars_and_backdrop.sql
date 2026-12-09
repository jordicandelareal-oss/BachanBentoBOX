-- ============================================================================
-- v28_staff_avatars_and_backdrop.sql
-- Añade soporte de foto de avatar personalizada (avatar_url) en staff_members,
-- actualiza los RPCs SECURITY DEFINER sin romper operarios ni PINs existentes,
-- y añade login_backdrop por defecto en security_config (public.app_settings).
-- ============================================================================

ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS avatar_url text;

-- ── 1. Actualizar list_staff_directory para devolver avatar_url ──────────────
DROP FUNCTION IF EXISTS public.list_staff_directory(boolean);

CREATE FUNCTION public.list_staff_directory(p_include_inactive boolean DEFAULT false)
RETURNS TABLE (
  id                    uuid,
  name                  text,
  avatar_emoji          text,
  avatar_color          text,
  avatar_url            text,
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
    m.avatar_url,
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

-- ── 2. Actualizar verify_staff_pin para devolver avatar_url ──────────────────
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
        'avatar_url', v_member.avatar_url,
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

-- ── 3. Actualizar admin_upsert_staff_member para aceptar p_avatar_url ────────
DROP FUNCTION IF EXISTS public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean);

CREATE FUNCTION public.admin_upsert_staff_member(
  p_admin_staff_id uuid,
  p_id             uuid DEFAULT NULL,
  p_name           text DEFAULT NULL,
  p_role_id        text DEFAULT NULL,
  p_avatar_emoji   text DEFAULT '👤',
  p_avatar_color   text DEFAULT '#0c1c2e',
  p_pin            text DEFAULT NULL,
  p_is_active      boolean DEFAULT true,
  p_avatar_url     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_name text;
  v_clean_pin  text;
  v_clean_url  text;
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

  v_clean_url := NULLIF(TRIM(COALESCE(p_avatar_url, '')), '');

  IF p_id IS NULL THEN
    IF v_clean_pin IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Indica un PIN inicial de 4 dígitos para el nuevo operario.');
    END IF;

    INSERT INTO public.staff_members (name, role_id, avatar_emoji, avatar_color, avatar_url, pin_hash, is_active)
    VALUES (
      v_clean_name,
      p_role_id,
      COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), '👤'),
      COALESCE(NULLIF(TRIM(p_avatar_color), ''), '#0c1c2e'),
      v_clean_url,
      extensions.crypt(v_clean_pin, extensions.gen_salt('bf')),
      COALESCE(p_is_active, true)
    )
    RETURNING id INTO v_saved_id;
  ELSE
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
        avatar_url   = v_clean_url,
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

GRANT EXECUTE ON FUNCTION public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean, text) TO anon, authenticated;

-- ── 4. Incluir login_backdrop por defecto en security_config ─────────────────
UPDATE public.app_settings
SET value = value || '{"login_backdrop": {"mode": "logo", "imageUrl": "", "videoUrl": ""}}'::jsonb,
    updated_at = now()
WHERE key = 'security_config'
  AND NOT (value ? 'login_backdrop');
