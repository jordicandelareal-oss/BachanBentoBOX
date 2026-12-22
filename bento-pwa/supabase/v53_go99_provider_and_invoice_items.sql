-- ═══════════════════════════════════════════════════════════════
-- v53: Alta GO 99 + líneas de factura (supplier_invoice_items)
--      + soporte de sincronización de facturas con Google Sheets
-- ═══════════════════════════════════════════════════════════════

-- 1. Alta idempotente de GO 99 en public.providers (evita duplicados por CIF o nombre)
DO $$
DECLARE
  v_existing_id uuid;
BEGIN
  SELECT id INTO v_existing_id
  FROM public.providers
  WHERE tax_id = 'B02633972'
     OR lower(trim(name)) = 'go 99'
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.providers
    SET
      name = 'GO 99',
      legal_name = 'GRUPO ORIENTAL 99 S.L.',
      tax_id = 'B02633972',
      address = 'Arzobispo Loaces 17, 03003 Alicante',
      landline_phone = '865820296',
      phone = COALESCE(NULLIF(trim(phone), ''), '865820296'),
      payment_method = 'Tarjeta de crédito',
      customer_code = '5641561561562048',
      notes = CASE
        WHEN COALESCE(trim(notes), '') = '' THEN 'Categoría: Supermercado asiático. ID Cliente: 5641561561562048'
        ELSE notes
      END
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.providers (
      name,
      legal_name,
      tax_id,
      address,
      landline_phone,
      phone,
      payment_method,
      customer_code,
      notes
    ) VALUES (
      'GO 99',
      'GRUPO ORIENTAL 99 S.L.',
      'B02633972',
      'Arzobispo Loaces 17, 03003 Alicante',
      '865820296',
      '865820296',
      'Tarjeta de crédito',
      '5641561561562048',
      'Categoría: Supermercado asiático. ID Cliente: 5641561561562048'
    );
  END IF;
END $$;

-- 2. Columnas fiscales/plantilla en public.supplier_invoices
ALTER TABLE public.supplier_invoices
  ADD COLUMN IF NOT EXISTS supplier_tax_id text,
  ADD COLUMN IF NOT EXISTS template_key text,
  ADD COLUMN IF NOT EXISTS pdf_totals_balanced boolean;

-- 3. Tabla de líneas de factura de proveedor (insumo existente / nuevo / gasto general)
CREATE TABLE IF NOT EXISTS public.supplier_invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.supplier_invoices(id) ON DELETE CASCADE,
  line_order integer NOT NULL DEFAULT 0,
  description text NOT NULL,
  quantity numeric(12,3) NOT NULL DEFAULT 1,
  unit_price_gross numeric(12,4),
  line_total_gross numeric(12,2),
  vat_rate numeric(5,2) NOT NULL DEFAULT 21,
  unit_price_net numeric(12,4) NOT NULL DEFAULT 0,
  line_total_net numeric(12,2) NOT NULL DEFAULT 0,
  classification text NOT NULL DEFAULT 'general_expense'
    CHECK (classification IN ('ingredient_existing', 'ingredient_new', 'general_expense')),
  ingredient_id uuid REFERENCES public.ingredients(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_invoice_items_invoice_id
  ON public.supplier_invoice_items(invoice_id);

ALTER TABLE public.supplier_invoice_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supplier_invoice_items_select_all" ON public.supplier_invoice_items;
CREATE POLICY "supplier_invoice_items_select_all"
  ON public.supplier_invoice_items FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "supplier_invoice_items_insert_all" ON public.supplier_invoice_items;
CREATE POLICY "supplier_invoice_items_insert_all"
  ON public.supplier_invoice_items FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "supplier_invoice_items_update_all" ON public.supplier_invoice_items;
CREATE POLICY "supplier_invoice_items_update_all"
  ON public.supplier_invoice_items FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "supplier_invoice_items_delete_all" ON public.supplier_invoice_items;
CREATE POLICY "supplier_invoice_items_delete_all"
  ON public.supplier_invoice_items FOR DELETE
  TO anon, authenticated
  USING (true);

-- 4. Extender constraint de outbox para permitir 'supplier_invoice' y crear trigger
ALTER TABLE public.sheets_sync_outbox
  DROP CONSTRAINT IF EXISTS sheets_sync_outbox_entity_type_check;

ALTER TABLE public.sheets_sync_outbox
  ADD CONSTRAINT sheets_sync_outbox_entity_type_check
  CHECK (entity_type = ANY (ARRAY['provider'::text, 'ingredient'::text, 'recipe'::text, 'financial'::text, 'cash_session'::text, 'supplier_invoice'::text]));

CREATE OR REPLACE FUNCTION public.enqueue_supplier_invoice_sheets_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.sheets_sync_outbox (entity_type, entity_id, operation, status, next_retry_at, updated_at)
    VALUES ('supplier_invoice', OLD.id, 'DELETE', 'pending', now(), now())
    ON CONFLICT (entity_type, entity_id)
    DO UPDATE SET operation = 'DELETE', status = 'pending', next_retry_at = now(), updated_at = now();
    RETURN OLD;
  END IF;

  INSERT INTO public.sheets_sync_outbox (entity_type, entity_id, operation, status, next_retry_at, updated_at)
  VALUES ('supplier_invoice', NEW.id, 'UPSERT', 'pending', now(), now())
  ON CONFLICT (entity_type, entity_id)
  DO UPDATE SET operation = 'UPSERT', status = 'pending', next_retry_at = now(), updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_supplier_invoices_sheets_sync ON public.supplier_invoices;
CREATE TRIGGER trg_supplier_invoices_sheets_sync
AFTER INSERT OR UPDATE OR DELETE ON public.supplier_invoices
FOR EACH ROW EXECUTE FUNCTION public.enqueue_supplier_invoice_sheets_sync();

-- 5. Encolar sincronización de GO 99 hacia Google Sheets
INSERT INTO public.sheets_sync_outbox (entity_type, entity_id, operation, status, next_retry_at, updated_at)
SELECT 'provider', p.id, 'UPSERT', 'pending', now(), now()
FROM public.providers p
WHERE p.tax_id = 'B02633972'
LIMIT 1
ON CONFLICT (entity_type, entity_id)
DO UPDATE SET operation = 'UPSERT', status = 'pending', next_retry_at = now(), updated_at = now();
