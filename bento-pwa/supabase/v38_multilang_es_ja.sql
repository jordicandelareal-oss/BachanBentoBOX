-- ============================================================================
-- v38: Soporte Multi-Idioma (Español 'es' / 日本語 'ja')
--   1. public.staff_members.preferred_language ('es' | 'ja', default 'es')
--   2. public.recipes (name_ja, description_ja), public.menu_items (name_ja, description_ja),
--      public.ingredients (japanese_name IF NOT EXISTS)
--   3. RPCs actualizados: list_staff_directory, verify_staff_pin, admin_upsert_staff_member,
--      get_public_menu (con herencia automática desde recipes / ingredients)
--   4. Trigger suave de propagación recipes.name_ja -> menu_items.name_ja
-- ============================================================================

-- ── 1. Columnas multi-idioma ─────────────────────────────────────────────────
ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'es';

ALTER TABLE public.staff_members
  DROP CONSTRAINT IF EXISTS chk_staff_members_preferred_language;

ALTER TABLE public.staff_members
  ADD CONSTRAINT chk_staff_members_preferred_language
  CHECK (preferred_language IN ('es', 'ja'));

ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS name_ja TEXT,
  ADD COLUMN IF NOT EXISTS description_ja TEXT;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS name_ja TEXT,
  ADD COLUMN IF NOT EXISTS description_ja TEXT;

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS japanese_name TEXT;

-- ── 2. Propagación suave de name_ja / description_ja desde recipes -> menu_items ──
CREATE OR REPLACE FUNCTION public.trg_recipes_sync_ja_to_menu_items()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.name_ja IS DISTINCT FROM OLD.name_ja)
     OR (NEW.description_ja IS DISTINCT FROM OLD.description_ja) THEN
    UPDATE public.menu_items
    SET
      name_ja = CASE
        WHEN name_ja IS NULL OR btrim(name_ja) = '' OR name_ja = OLD.name_ja
          THEN NULLIF(btrim(COALESCE(NEW.name_ja, '')), '')
        ELSE name_ja
      END,
      description_ja = CASE
        WHEN description_ja IS NULL OR btrim(description_ja) = '' OR description_ja = OLD.description_ja
          THEN NULLIF(btrim(COALESCE(NEW.description_ja, '')), '')
        ELSE description_ja
      END
    WHERE recipe_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_recipes_sync_ja_to_menu_items ON public.recipes;
CREATE TRIGGER trigger_recipes_sync_ja_to_menu_items
AFTER UPDATE OF name_ja, description_ja ON public.recipes
FOR EACH ROW
EXECUTE FUNCTION public.trg_recipes_sync_ja_to_menu_items();

-- ── 3. Actualizar list_staff_directory para devolver preferred_language ──────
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
  preferred_language    text,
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
    COALESCE(m.preferred_language, 'es') AS preferred_language,
    m.is_active,
    m.last_login_at,
    m.created_at
  FROM public.staff_members m
  JOIN public.staff_roles r ON r.id = m.role_id
  WHERE (p_include_inactive OR m.is_active = true)
  ORDER BY r.sort_order ASC, m.created_at ASC, m.name ASC;
$$;

GRANT EXECUTE ON FUNCTION public.list_staff_directory(boolean) TO anon, authenticated;

-- ── 4. Actualizar verify_staff_pin para devolver preferred_language ──────────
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
  v_salt         text;
  v_verifier     text;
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
    v_salt := COALESCE(v_member.offline_pin_salt, encode(extensions.gen_random_bytes(16), 'hex'));
    v_verifier := COALESCE(
      v_member.offline_pin_verifier,
      encode(extensions.digest(v_salt || ':' || v_member.id::text || ':' || v_clean_pin, 'sha256'), 'hex')
    );

    UPDATE public.staff_members
    SET failed_attempts      = 0,
        locked_until         = NULL,
        last_login_at        = now(),
        offline_pin_salt     = v_salt,
        offline_pin_verifier = v_verifier,
        updated_at           = now()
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
        'preferred_language', COALESCE(v_member.preferred_language, 'es'),
        'permissions', v_role.permissions
      ),
      'offline_verifier', jsonb_build_object(
        'id', v_member.id,
        'salt', v_salt,
        'verifier', v_verifier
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

-- ── 5. Actualizar admin_upsert_staff_member para aceptar p_preferred_language ─
DROP FUNCTION IF EXISTS public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean, text);

CREATE OR REPLACE FUNCTION public.admin_upsert_staff_member(
  p_admin_staff_id     uuid,
  p_id                 uuid DEFAULT NULL,
  p_name               text DEFAULT NULL,
  p_role_id            text DEFAULT NULL,
  p_avatar_emoji       text DEFAULT '👤',
  p_avatar_color       text DEFAULT '#0c1c2e',
  p_pin                text DEFAULT NULL,
  p_is_active          boolean DEFAULT true,
  p_avatar_url         text DEFAULT NULL,
  p_preferred_language text DEFAULT 'es'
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
  v_clean_lang text;
  v_saved_id   uuid;
  v_active_admins integer;
  v_salt       text;
  v_verifier   text;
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
  v_clean_lang := LOWER(TRIM(COALESCE(p_preferred_language, 'es')));
  IF v_clean_lang NOT IN ('es', 'ja') THEN
    v_clean_lang := 'es';
  END IF;

  IF p_id IS NULL THEN
    IF v_clean_pin IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Indica un PIN inicial de 4 dígitos para el nuevo operario.');
    END IF;

    v_saved_id := gen_random_uuid();
    v_salt := encode(extensions.gen_random_bytes(16), 'hex');
    v_verifier := encode(extensions.digest(v_salt || ':' || v_saved_id::text || ':' || v_clean_pin, 'sha256'), 'hex');

    INSERT INTO public.staff_members (
      id, name, role_id, avatar_emoji, avatar_color, avatar_url, preferred_language,
      pin_hash, offline_pin_salt, offline_pin_verifier, is_active
    )
    VALUES (
      v_saved_id,
      v_clean_name,
      p_role_id,
      COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), '👤'),
      COALESCE(NULLIF(TRIM(p_avatar_color), ''), '#0c1c2e'),
      v_clean_url,
      v_clean_lang,
      extensions.crypt(v_clean_pin, extensions.gen_salt('bf')),
      v_salt,
      v_verifier,
      COALESCE(p_is_active, true)
    );
  ELSE
    IF COALESCE(p_is_active, true) = false OR p_role_id <> 'admin' THEN
      SELECT COUNT(*) INTO v_active_admins
      FROM public.staff_members
      WHERE role_id = 'admin' AND is_active = true AND id <> p_id;
      IF v_active_admins = 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Debe quedar al menos un Administrador activo.');
      END IF;
    END IF;

    IF v_clean_pin IS NOT NULL THEN
      v_salt := encode(extensions.gen_random_bytes(16), 'hex');
      v_verifier := encode(extensions.digest(v_salt || ':' || p_id::text || ':' || v_clean_pin, 'sha256'), 'hex');
    END IF;

    UPDATE public.staff_members
    SET name                 = v_clean_name,
        role_id              = p_role_id,
        avatar_emoji         = COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), avatar_emoji),
        avatar_color         = COALESCE(NULLIF(TRIM(p_avatar_color), ''), avatar_color),
        avatar_url           = v_clean_url,
        preferred_language   = v_clean_lang,
        is_active            = COALESCE(p_is_active, is_active),
        pin_hash             = CASE WHEN v_clean_pin IS NOT NULL THEN extensions.crypt(v_clean_pin, extensions.gen_salt('bf')) ELSE pin_hash END,
        offline_pin_salt     = CASE WHEN v_clean_pin IS NOT NULL THEN v_salt ELSE offline_pin_salt END,
        offline_pin_verifier = CASE WHEN v_clean_pin IS NOT NULL THEN v_verifier ELSE offline_pin_verifier END,
        failed_attempts      = CASE WHEN v_clean_pin IS NOT NULL THEN 0 ELSE failed_attempts END,
        locked_until         = CASE WHEN v_clean_pin IS NOT NULL THEN NULL ELSE locked_until END,
        updated_at           = now()
    WHERE id = p_id
    RETURNING id INTO v_saved_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_saved_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean, text, text) TO anon, authenticated;

-- ── 6. Actualizar get_public_menu() con name_ja y description_ja ─────────────
DROP FUNCTION IF EXISTS public.get_public_menu();

CREATE FUNCTION public.get_public_menu()
RETURNS TABLE (
  id                    UUID,
  name                  TEXT,
  name_ja               TEXT,
  description           TEXT,
  description_ja        TEXT,
  price                 NUMERIC,
  image_url             TEXT,
  quantity_multiplier   NUMERIC,
  menu_category_id      UUID,
  sort_order            INTEGER,
  allergens             TEXT[],
  is_sold_out           BOOLEAN,
  daily_stock_remaining INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    m.id,
    m.name,
    COALESCE(
      NULLIF(btrim(m.name_ja), ''),
      NULLIF(btrim(r.name_ja), ''),
      NULLIF(btrim(i.japanese_name), '')
    )::TEXT AS name_ja,
    m.description,
    COALESCE(
      NULLIF(btrim(m.description_ja), ''),
      NULLIF(btrim(r.description_ja), '')
    )::TEXT AS description_ja,
    m.price,
    m.image_url,
    COALESCE(m.quantity_multiplier, 1)::NUMERIC,
    m.menu_category_id,
    COALESCE(m.sort_order, 0)::INTEGER,
    COALESCE(m.allergens, '{}'::TEXT[]),
    COALESCE(m.is_sold_out, false)::BOOLEAN,
    m.daily_stock_remaining::INTEGER
  FROM public.menu_items m
  LEFT JOIN public.recipes r ON r.id = m.recipe_id
  LEFT JOIN public.ingredients i ON i.id = m.ingredient_id
  WHERE m.active = TRUE
  ORDER BY m.sort_order ASC NULLS LAST, m.name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_menu() TO anon, authenticated, service_role;
