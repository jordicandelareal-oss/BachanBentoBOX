-- ============================================================================
-- v40: Registro de mermas por voz/chat (Nana IA v3)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.stock_waste_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ingredient_id uuid REFERENCES public.ingredients(id) ON DELETE SET NULL,
  ingredient_name text NOT NULL,
  quantity numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit text DEFAULT 'kg',
  reason text,
  staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  staff_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_waste_logs_created_at
  ON public.stock_waste_logs (created_at DESC);

ALTER TABLE public.stock_waste_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "stock_waste_logs_select_all" ON public.stock_waste_logs;
CREATE POLICY "stock_waste_logs_select_all"
  ON public.stock_waste_logs FOR SELECT
  TO authenticated, anon
  USING (true);

DROP POLICY IF EXISTS "stock_waste_logs_insert_all" ON public.stock_waste_logs;
CREATE POLICY "stock_waste_logs_insert_all"
  ON public.stock_waste_logs FOR INSERT
  TO authenticated, anon
  WITH CHECK (true);
