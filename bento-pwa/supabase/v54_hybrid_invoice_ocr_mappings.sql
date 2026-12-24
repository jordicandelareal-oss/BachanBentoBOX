-- ═══════════════════════════════════════════════════════════════════════════
-- v54: Motor Híbrido Universal de Lectura de Facturas y Albaranes con Nana IA
--      - Memoria aprendida (provider_product_mappings)
--      - Ampliación de supplier_invoices y supplier_invoice_items
--      - Privacidad del bucket supplier-invoices (Signed URLs)
--      - RPC transaccional confirm_supplier_invoice (SECURITY DEFINER)
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Tabla de Memoria Aprendida por Proveedor
CREATE TABLE IF NOT EXISTS public.provider_product_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.providers(id) ON DELETE CASCADE,
  supplier_code text,
  normalized_description text NOT NULL,
  ean text,
  ingredient_id uuid REFERENCES public.ingredients(id) ON DELETE SET NULL,
  classification text NOT NULL DEFAULT 'ingredient_existing'
    CHECK (classification IN ('ingredient_existing', 'general_expense')),
  conversion_factor numeric(12,4) NOT NULL DEFAULT 1,
  last_unit_price_net numeric(12,4),
  times_confirmed integer NOT NULL DEFAULT 1,
  last_confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ppm_provider_code
  ON public.provider_product_mappings (provider_id, lower(trim(supplier_code)))
  WHERE supplier_code IS NOT NULL AND trim(supplier_code) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_ppm_provider_desc
  ON public.provider_product_mappings (provider_id, normalized_description);

ALTER TABLE public.provider_product_mappings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ppm_select_all" ON public.provider_product_mappings;
CREATE POLICY "ppm_select_all"
  ON public.provider_product_mappings FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "ppm_insert_all" ON public.provider_product_mappings;
CREATE POLICY "ppm_insert_all"
  ON public.provider_product_mappings FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "ppm_update_all" ON public.provider_product_mappings;
CREATE POLICY "ppm_update_all"
  ON public.provider_product_mappings FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "ppm_delete_all" ON public.provider_product_mappings;
CREATE POLICY "ppm_delete_all"
  ON public.provider_product_mappings FOR DELETE
  TO anon, authenticated
  USING (true);

-- 2. Ampliación de public.supplier_invoices
ALTER TABLE public.supplier_invoices
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS prices_include_vat boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_breakdown jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS parsed_by_nana boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_invoices_provider_number
  ON public.supplier_invoices (supplier_id, lower(trim(invoice_number)))
  WHERE supplier_id IS NOT NULL AND invoice_number IS NOT NULL AND trim(invoice_number) <> '';

-- 3. Ampliación de public.supplier_invoice_items
ALTER TABLE public.supplier_invoice_items
  ADD COLUMN IF NOT EXISTS supplier_code text,
  ADD COLUMN IF NOT EXISTS ean text,
  ADD COLUMN IF NOT EXISTS discount_percent numeric(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unit_label text,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(12,4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS match_source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS confidence numeric(4,2);

-- 4. Bucket privado supplier-invoices con políticas RLS (Signed URLs)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('supplier-invoices', 'supplier-invoices', false, 20971520)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "supplier_invoices_objects_select" ON storage.objects;
CREATE POLICY "supplier_invoices_objects_select"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_objects_insert" ON storage.objects;
CREATE POLICY "supplier_invoices_objects_insert"
  ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_objects_update" ON storage.objects;
CREATE POLICY "supplier_invoices_objects_update"
  ON storage.objects FOR UPDATE
  TO anon, authenticated
  USING (bucket_id = 'supplier-invoices')
  WITH CHECK (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_objects_delete" ON storage.objects;
CREATE POLICY "supplier_invoices_objects_delete"
  ON storage.objects FOR DELETE
  TO anon, authenticated
  USING (bucket_id = 'supplier-invoices');

-- 5. RPC Transaccional confirm_supplier_invoice (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.confirm_supplier_invoice(
  p_staff_id uuid,
  p_invoice jsonb,
  p_lines jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff record;
  v_perms jsonb;
  v_allowed boolean := false;
  v_invoice_id uuid;
  v_supplier_id uuid;
  v_invoice_number text;
  v_dup_id uuid;
  v_line jsonb;
  v_idx integer := 0;
  v_cls text;
  v_ing_id uuid;
  v_qty numeric;
  v_conv numeric;
  v_delta_stock numeric;
  v_unit_net numeric;
  v_line_net numeric;
  v_vat_rate numeric;
  v_disc numeric;
  v_sku text;
  v_ean text;
  v_desc text;
  v_norm_desc text;
  v_cur_price numeric;
  v_cur_sku text;
  v_cur_barcode text;
  v_updated_count integer := 0;
  v_created_count integer := 0;
  v_expense_count integer := 0;
  v_weight_unit_id constant uuid := 'c39f0ea5-5325-4876-8395-940b4995ce4a';
  v_piece_unit_id constant uuid := '6b013d2c-2079-41fc-a210-2f8e1cb11e41';
  v_is_unit boolean;
BEGIN
  -- 5.1 Control estricto de rol en servidor (solo admin / head_chef o can_use_nana = true)
  SELECT s.id, s.role_id, s.is_active, r.permissions
    INTO v_staff
  FROM public.staff_members s
  LEFT JOIN public.staff_roles r ON r.id = s.role_id
  WHERE s.id = p_staff_id
  LIMIT 1;

  IF NOT FOUND OR COALESCE(v_staff.is_active, false) = false THEN
    RAISE EXCEPTION 'Operario no válido o inactivo.';
  END IF;

  v_perms := COALESCE(v_staff.permissions, '{}'::jsonb);
  IF v_staff.role_id = 'admin' THEN
    v_allowed := COALESCE((v_perms->>'can_use_nana')::boolean, true);
  ELSIF v_staff.role_id = 'head_chef' THEN
    v_allowed := COALESCE((v_perms->>'can_use_nana')::boolean, true);
  ELSE
    v_allowed := COALESCE((v_perms->>'can_use_nana')::boolean, false);
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Acceso denegado: solo Administrador o Jefe de Cocina pueden confirmar facturas en almacén.';
  END IF;

  -- 5.2 Extraer cabecera y validar duplicados
  v_invoice_id := NULLIF(p_invoice->>'id', '')::uuid;
  v_supplier_id := NULLIF(p_invoice->>'supplier_id', '')::uuid;
  v_invoice_number := trim(COALESCE(p_invoice->>'invoice_number', ''));

  IF v_invoice_number = '' THEN
    RAISE EXCEPTION 'El número de factura/documento es obligatorio.';
  END IF;

  IF v_supplier_id IS NOT NULL THEN
    SELECT id INTO v_dup_id
    FROM public.supplier_invoices
    WHERE supplier_id = v_supplier_id
      AND lower(trim(invoice_number)) = lower(v_invoice_number)
      AND (v_invoice_id IS NULL OR id <> v_invoice_id)
    LIMIT 1;

    IF v_dup_id IS NOT NULL THEN
      RAISE EXCEPTION 'Factura duplicada: ya existe el documento % para este proveedor.', v_invoice_number;
    END IF;
  END IF;

  -- 5.3 Insertar o actualizar cabecera
  IF v_invoice_id IS NOT NULL THEN
    UPDATE public.supplier_invoices
    SET
      document_type = COALESCE(NULLIF(p_invoice->>'document_type', ''), 'factura'),
      supplier_id = v_supplier_id,
      supplier_name = COALESCE(NULLIF(trim(p_invoice->>'supplier_name'), ''), 'Proveedor sin nombre'),
      supplier_tax_id = NULLIF(trim(p_invoice->>'supplier_tax_id'), ''),
      invoice_number = v_invoice_number,
      issue_date = COALESCE(NULLIF(p_invoice->>'issue_date', '')::date, CURRENT_DATE),
      due_date = NULLIF(p_invoice->>'due_date', '')::date,
      base_amount = COALESCE((p_invoice->>'base_amount')::numeric, 0),
      vat_rate = COALESCE((p_invoice->>'vat_rate')::numeric, 0),
      vat_amount = COALESCE((p_invoice->>'vat_amount')::numeric, 0),
      total_amount = COALESCE((p_invoice->>'total_amount')::numeric, 0),
      status = COALESCE(NULLIF(p_invoice->>'status', ''), 'pendiente'),
      payment_method = COALESCE(NULLIF(p_invoice->>'payment_method', ''), 'transferencia'),
      attachment_url = NULLIF(p_invoice->>'attachment_url', ''),
      attachment_name = NULLIF(p_invoice->>'attachment_name', ''),
      storage_path = NULLIF(p_invoice->>'storage_path', ''),
      prices_include_vat = COALESCE((p_invoice->>'prices_include_vat')::boolean, false),
      tax_breakdown = COALESCE(p_invoice->'tax_breakdown', '[]'::jsonb),
      parsed_by_nana = COALESCE((p_invoice->>'parsed_by_nana')::boolean, false),
      pdf_totals_balanced = (p_invoice->>'pdf_totals_balanced')::boolean,
      notes = NULLIF(p_invoice->>'notes', ''),
      updated_at = now()
    WHERE id = v_invoice_id;
  ELSE
    INSERT INTO public.supplier_invoices (
      document_type, supplier_id, supplier_name, supplier_tax_id,
      invoice_number, issue_date, due_date,
      base_amount, vat_rate, vat_amount, total_amount,
      status, payment_method, attachment_url, attachment_name, storage_path,
      prices_include_vat, tax_breakdown, parsed_by_nana, pdf_totals_balanced, notes
    ) VALUES (
      COALESCE(NULLIF(p_invoice->>'document_type', ''), 'factura'),
      v_supplier_id,
      COALESCE(NULLIF(trim(p_invoice->>'supplier_name'), ''), 'Proveedor sin nombre'),
      NULLIF(trim(p_invoice->>'supplier_tax_id'), ''),
      v_invoice_number,
      COALESCE(NULLIF(p_invoice->>'issue_date', '')::date, CURRENT_DATE),
      NULLIF(p_invoice->>'due_date', '')::date,
      COALESCE((p_invoice->>'base_amount')::numeric, 0),
      COALESCE((p_invoice->>'vat_rate')::numeric, 0),
      COALESCE((p_invoice->>'vat_amount')::numeric, 0),
      COALESCE((p_invoice->>'total_amount')::numeric, 0),
      COALESCE(NULLIF(p_invoice->>'status', ''), 'pendiente'),
      COALESCE(NULLIF(p_invoice->>'payment_method', ''), 'transferencia'),
      NULLIF(p_invoice->>'attachment_url', ''),
      NULLIF(p_invoice->>'attachment_name', ''),
      NULLIF(p_invoice->>'storage_path', ''),
      COALESCE((p_invoice->>'prices_include_vat')::boolean, false),
      COALESCE(p_invoice->'tax_breakdown', '[]'::jsonb),
      COALESCE((p_invoice->>'parsed_by_nana')::boolean, false),
      (p_invoice->>'pdf_totals_balanced')::boolean,
      NULLIF(p_invoice->>'notes', '')
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  -- 5.4 Reemplazar líneas y aplicar movimientos en almacén + memoria aprendida
  DELETE FROM public.supplier_invoice_items WHERE invoice_id = v_invoice_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb))
  LOOP
    v_desc := trim(COALESCE(v_line->>'description', v_line->>'raw_description', ''));
    IF v_desc = '' THEN
      CONTINUE;
    END IF;

    v_norm_desc := regexp_replace(lower(v_desc), '[^a-z0-9\s]', ' ', 'g');
    v_norm_desc := trim(regexp_replace(v_norm_desc, '\s+', ' ', 'g'));
    v_cls := COALESCE(NULLIF(v_line->>'classification', ''), 'general_expense');
    IF v_cls NOT IN ('ingredient_existing', 'ingredient_new', 'general_expense') THEN
      v_cls := 'general_expense';
    END IF;

    v_qty := COALESCE((v_line->>'quantity')::numeric, 1);
    v_conv := GREATEST(COALESCE((v_line->>'conversion_factor')::numeric, 1), 0.0001);
    v_delta_stock := v_qty * v_conv;
    v_unit_net := GREATEST(COALESCE((v_line->>'unit_price_net')::numeric, 0), 0);
    v_line_net := GREATEST(COALESCE((v_line->>'line_total_net')::numeric, v_unit_net * v_qty), 0);
    v_vat_rate := COALESCE((v_line->>'vat_rate')::numeric, (v_line->>'tax_rate')::numeric, 21);
    v_disc := COALESCE((v_line->>'discount_percent')::numeric, 0);
    v_sku := NULLIF(trim(COALESCE(v_line->>'supplier_code', '')), '');
    v_ean := NULLIF(trim(COALESCE(v_line->>'ean', '')), '');
    v_ing_id := NULLIF(v_line->>'ingredient_id', '')::uuid;

    IF v_cls = 'ingredient_existing' AND v_ing_id IS NOT NULL THEN
      SELECT purchase_price, supplier_sku, barcode
        INTO v_cur_price, v_cur_sku, v_cur_barcode
      FROM public.ingredients
      WHERE id = v_ing_id;

      IF FOUND THEN
        -- Solo actualiza purchase_price si cambió (IS DISTINCT FROM) para evitar cascadas innecesarias
        UPDATE public.ingredients
        SET
          stock = COALESCE(stock, 0) + v_delta_stock,
          purchase_price = CASE WHEN v_unit_net > 0 AND v_cur_price IS DISTINCT FROM v_unit_net THEN v_unit_net ELSE purchase_price END,
          supplier_sku = CASE WHEN COALESCE(trim(v_cur_sku), '') = '' AND v_sku IS NOT NULL THEN v_sku ELSE supplier_sku END,
          barcode = CASE WHEN COALESCE(trim(v_cur_barcode), '') = '' AND v_ean IS NOT NULL THEN v_ean ELSE barcode END,
          provider_id = CASE WHEN provider_id IS NULL AND v_supplier_id IS NOT NULL THEN v_supplier_id ELSE provider_id END
        WHERE id = v_ing_id;

        v_updated_count := v_updated_count + 1;
      END IF;
    ELSIF v_cls = 'ingredient_new' THEN
      v_is_unit := lower(COALESCE(v_line->>'new_unit', 'ud')) IN ('ud', 'unidad', 'unidades', 'pz', 'pza');
      INSERT INTO public.ingredients (
        name,
        category_id,
        provider_id,
        provider,
        supplier_sku,
        provider_product_code,
        barcode,
        purchase_price,
        purchase_format,
        calculation_type,
        unit_id,
        waste_percentage,
        stock,
        min_stock,
        max_stock,
        stock_mode,
        allergens,
        allergens_reviewed
      ) VALUES (
        v_desc,
        NULLIF(v_line->>'new_category_id', '')::uuid,
        v_supplier_id,
        NULLIF(trim(p_invoice->>'supplier_name'), ''),
        v_sku,
        v_sku,
        v_ean,
        v_unit_net,
        CASE WHEN v_is_unit THEN GREATEST(v_conv, 1) ELSE GREATEST(v_conv, 1000) END,
        CASE WHEN v_is_unit THEN 'unidad' ELSE 'peso' END,
        CASE WHEN v_is_unit THEN v_piece_unit_id ELSE v_weight_unit_id END,
        COALESCE((v_line->>'new_waste')::numeric, 0),
        v_delta_stock,
        0,
        0,
        'auto',
        '[]'::jsonb,
        false
      )
      RETURNING id INTO v_ing_id;

      v_created_count := v_created_count + 1;
    ELSE
      v_ing_id := NULL;
      v_expense_count := v_expense_count + 1;
    END IF;

    -- Insertar línea de factura
    INSERT INTO public.supplier_invoice_items (
      invoice_id, line_order, description, quantity,
      unit_price_gross, line_total_gross, vat_rate,
      unit_price_net, line_total_net, classification, ingredient_id,
      supplier_code, ean, discount_percent, unit_label,
      conversion_factor, match_source, confidence
    ) VALUES (
      v_invoice_id, v_idx, v_desc, v_qty,
      (v_line->>'unit_price_gross')::numeric,
      (v_line->>'line_total_gross')::numeric,
      v_vat_rate,
      v_unit_net,
      v_line_net,
      v_cls,
      v_ing_id,
      v_sku,
      v_ean,
      v_disc,
      NULLIF(v_line->>'unit_label', ''),
      v_conv,
      COALESCE(NULLIF(v_line->>'match_source', ''), 'manual'),
      (v_line->>'confidence')::numeric
    );

    -- Guardar/refrescar memoria aprendida en provider_product_mappings
    IF v_supplier_id IS NOT NULL AND v_norm_desc <> '' THEN
      INSERT INTO public.provider_product_mappings (
        provider_id, supplier_code, normalized_description, ean,
        ingredient_id, classification, conversion_factor,
        last_unit_price_net, times_confirmed, last_confirmed_at
      ) VALUES (
        v_supplier_id,
        v_sku,
        v_norm_desc,
        v_ean,
        CASE WHEN v_cls = 'general_expense' THEN NULL ELSE v_ing_id END,
        CASE WHEN v_cls = 'general_expense' THEN 'general_expense' ELSE 'ingredient_existing' END,
        v_conv,
        v_unit_net,
        1,
        now()
      )
      ON CONFLICT (provider_id, normalized_description)
      DO UPDATE SET
        supplier_code = COALESCE(EXCLUDED.supplier_code, public.provider_product_mappings.supplier_code),
        ean = COALESCE(EXCLUDED.ean, public.provider_product_mappings.ean),
        ingredient_id = EXCLUDED.ingredient_id,
        classification = EXCLUDED.classification,
        conversion_factor = EXCLUDED.conversion_factor,
        last_unit_price_net = EXCLUDED.last_unit_price_net,
        times_confirmed = public.provider_product_mappings.times_confirmed + 1,
        last_confirmed_at = now();
    END IF;

    v_idx := v_idx + 1;
  END LOOP;

  -- 5.5 Encolar sincronización de factura en sheets_sync_outbox (deduplicada)
  INSERT INTO public.sheets_sync_outbox (entity_type, entity_id, operation, status, next_retry_at, updated_at)
  VALUES ('supplier_invoice', v_invoice_id, 'UPSERT', 'pending', now(), now())
  ON CONFLICT (entity_type, entity_id)
  DO UPDATE SET operation = 'UPSERT', status = 'pending', next_retry_at = now(), updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'invoice_id', v_invoice_id,
    'updated_count', v_updated_count,
    'created_count', v_created_count,
    'expense_count', v_expense_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_supplier_invoice(uuid, jsonb, jsonb) TO anon, authenticated;
