-- v36: Soporte para importador de catálogos externos (Comminport y Tokio Ya)
-- 1. Columnas supplier_sku y japanese_name en public.ingredients
-- 2. Alta segura del proveedor Tokio Ya si no existía todavía
-- 3. Configuración inicial de external_catalogs_config en public.app_settings

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS supplier_sku TEXT,
  ADD COLUMN IF NOT EXISTS japanese_name TEXT;

UPDATE public.ingredients
SET supplier_sku = btrim(provider_product_code)
WHERE supplier_sku IS NULL
  AND provider_product_code IS NOT NULL
  AND btrim(provider_product_code) <> '';

CREATE INDEX IF NOT EXISTS idx_ingredients_provider_sku
  ON public.ingredients (provider_id, lower(btrim(supplier_sku)))
  WHERE supplier_sku IS NOT NULL;

-- Asegurar proveedor Tokio Ya en public.providers (Comminport ya existe)
INSERT INTO public.providers (name)
SELECT 'Tokio Ya'
WHERE NOT EXISTS (
  SELECT 1
  FROM public.providers
  WHERE lower(btrim(name)) IN ('tokio ya', 'tokyo ya', 'tokyo-ya')
);

-- Sembrar configuración editable de catálogos externos en app_settings
INSERT INTO public.app_settings (key, value, updated_at)
VALUES (
  'external_catalogs_config',
  jsonb_build_object(
    'catalogs', jsonb_build_array(
      jsonb_build_object(
        'id', 'comminport',
        'providerName', 'Comminport',
        'label', 'Catálogo Cominport 4T 2026 - Base Escandallo',
        'spreadsheetId', '1Naaic3HfffUuC0_npQHDKfrUG5BMiCDBe5JhGT3hicA',
        'sheetName', 'Catálogo Completo'
      ),
      jsonb_build_object(
        'id', 'tokio_ya',
        'providerName', 'Tokio Ya',
        'label', 'Catálogo Tokyo-Ya 2026 - Base Escandallo',
        'spreadsheetId', '1TRVB68HLnwADlFxxWJhgBw7Z3r8dCBjmT_4F34kXsNs',
        'sheetName', 'Catálogo Completo'
      )
    )
  ),
  now()
)
ON CONFLICT (key) DO NOTHING;
