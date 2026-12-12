-- ============================================================================
-- v41: Facturas y Albaranes de Proveedores (supplier_invoices) + Storage + Lead Time
-- ============================================================================

-- 1. Plazo de entrega configurable por proveedor
ALTER TABLE public.providers
  ADD COLUMN IF NOT EXISTS lead_time_days integer DEFAULT 1;

-- 2. Tabla integral de facturas y albaranes de proveedores
CREATE TABLE IF NOT EXISTS public.supplier_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type text NOT NULL DEFAULT 'factura' CHECK (document_type IN ('factura', 'albaran')),
  supplier_id uuid REFERENCES public.providers(id) ON DELETE SET NULL,
  supplier_name text NOT NULL,
  invoice_number text NOT NULL,
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  base_amount numeric(12, 2) NOT NULL DEFAULT 0,
  vat_rate numeric(5, 2) NOT NULL DEFAULT 10,
  vat_amount numeric(12, 2) NOT NULL DEFAULT 0,
  total_amount numeric(12, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'pagada', 'vencida')),
  payment_method text DEFAULT 'transferencia',
  attachment_url text,
  attachment_name text,
  parent_invoice_id uuid REFERENCES public.supplier_invoices(id) ON DELETE SET NULL,
  supplier_order_id uuid,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_issue_date
  ON public.supplier_invoices (issue_date DESC);

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_supplier_id
  ON public.supplier_invoices (supplier_id);

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_parent_id
  ON public.supplier_invoices (parent_invoice_id);

ALTER TABLE public.supplier_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supplier_invoices_select_all" ON public.supplier_invoices;
CREATE POLICY "supplier_invoices_select_all"
  ON public.supplier_invoices FOR SELECT
  TO authenticated, anon
  USING (true);

DROP POLICY IF EXISTS "supplier_invoices_insert_all" ON public.supplier_invoices;
CREATE POLICY "supplier_invoices_insert_all"
  ON public.supplier_invoices FOR INSERT
  TO authenticated, anon
  WITH CHECK (true);

DROP POLICY IF EXISTS "supplier_invoices_update_all" ON public.supplier_invoices;
CREATE POLICY "supplier_invoices_update_all"
  ON public.supplier_invoices FOR UPDATE
  TO authenticated, anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "supplier_invoices_delete_all" ON public.supplier_invoices;
CREATE POLICY "supplier_invoices_delete_all"
  ON public.supplier_invoices FOR DELETE
  TO authenticated, anon
  USING (true);

-- 3. Bucket de Supabase Storage para adjuntos PDF / imágenes de facturas y albaranes
INSERT INTO storage.buckets (id, name, public, allowed_mime_types)
VALUES (
  'supplier-invoices',
  'supplier-invoices',
  true,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

DROP POLICY IF EXISTS "supplier_invoices_storage_select" ON storage.objects;
CREATE POLICY "supplier_invoices_storage_select"
  ON storage.objects FOR SELECT
  TO authenticated, anon
  USING (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_storage_insert" ON storage.objects;
CREATE POLICY "supplier_invoices_storage_insert"
  ON storage.objects FOR INSERT
  TO authenticated, anon
  WITH CHECK (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_storage_update" ON storage.objects;
CREATE POLICY "supplier_invoices_storage_update"
  ON storage.objects FOR UPDATE
  TO authenticated, anon
  USING (bucket_id = 'supplier-invoices');

DROP POLICY IF EXISTS "supplier_invoices_storage_delete" ON storage.objects;
CREATE POLICY "supplier_invoices_storage_delete"
  ON storage.objects FOR DELETE
  TO authenticated, anon
  USING (bucket_id = 'supplier-invoices');
